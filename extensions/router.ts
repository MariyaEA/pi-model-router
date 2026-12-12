import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { buildSubtaskPrompt, parseSubtaskSpec, verifyContextIntegrity } from "../src/context/integrity.ts";
import { estimateTokens } from "@earendil-works/pi-coding-agent";

import type { ExtensionAPI, ExtensionContext } from
  "@earendil-works/pi-coding-agent";

import { RuntimeState } from
  "../src/context/runtime-state.ts";

import { contextFingerprint } from
  "../src/context/integrity.ts";

import { hasResponseHeadroom, RoutingCoordinator } from
  "../src/routing/coordinator.ts";

import { createEngine } from
  "../src/engines/index.ts";

import { describeStatus, describeTaskReceipt, pinnedAEstimate as buildPinnedAEstimate, repriceAtA, type DecisionSummary } from "../src/explain/route-status.ts";
import { payloadReasoningFields, switchLoss, type SwitchLoss } from "../src/context/switch-loss.ts";
import { cacheAssumptions, forecastOutput, forecastError, logicalPrefix, matchesPrefix, FORECAST_VERSION } from "../src/economics/forecast.ts";
import { estimateCall, type CallEstimate } from "../src/economics/estimator.ts";
import { fromRegistryCost } from
  "../src/economics/provider-pricing.ts";

import { TraceRecorder } from
  "../src/observability/trace.ts";

import {
  selectModelPool,
  recoveryRegistryIsSafe,
  requiredOpenRouterRouting,
  openRouterRoutingSatisfies,
  modelKey,
} from "../src/models.ts";

import type { ModelPricing } from
  "../src/economics/estimator.ts";

import { POLICY } from "../src/policy/config.ts";
import { isProtectedPath, protectedShellPaths } from "../src/policy/enforce.ts";
import { TurnDeadline } from "../src/routing/turn-deadline.ts";
import { HISTORICAL_USAGE_INVALID, SUBTASK_PATH, restoreBranch, validUsage } from "../src/context/session-history.ts";

type Mode = "routed" | "manual" | "pinned";
type Selection = {
  model: NonNullable<ExtensionContext["model"]>;
  effort: ReturnType<ExtensionAPI["getThinkingLevel"]>;
};

const SUBTASK_ENTRY = "pi-model-router.subtask.v1";
const SUBTASK_READY = "pi-model-router.subtask.ready.v1";

interface SubtaskHandoff {
  id: string;
  parentId: string;
  childId: string;
  costUsd: number;
  invalidUsage: boolean;
  paths: string[];
}

function readHandoff(
  ctx: ExtensionContext,
  { allowFork = false, initializing = false } = {},
): SubtaskHandoff | undefined {
  const manager = ctx.sessionManager;
  const branch = manager.getBranch();
  const entry = branch.find(item => item.type === "custom" && item.customType === SUBTASK_ENTRY);
  if (!entry || entry.type !== "custom") return;
  const data = entry.data as Partial<SubtaskHandoff> | undefined;
  if (!data || typeof data.id !== "string" || !data.id ||
      typeof data.childId !== "string" || !data.childId || typeof data.parentId !== "string" ||
      data.parentId === data.childId || typeof data.costUsd !== "number" ||
      !Number.isFinite(data.costUsd) || data.costUsd < 0 || typeof data.invalidUsage !== "boolean" ||
      !Array.isArray(data.paths) || data.paths.some(path => typeof path !== "string")) {
    throw new Error("Invalid router subtask handoff");
  }
  const acknowledged = branch.some(item =>
    item.type === "custom" && item.customType === SUBTASK_READY && item.data === data.id
  );
  // A real Pi fork copies the selected branch, including an acknowledged opening balance.
  if (data.childId !== manager.getSessionId() && !(allowFork && acknowledged)) {
    throw new Error("Subtask handoff does not belong to this session");
  }
  if (!acknowledged && !initializing) throw new Error("Subtask router never acknowledged this handoff");
  return data as SubtaskHandoff;
}

interface RouterOptions {
  now?: () => number;
  deadlineMs?: number;
  minimumResponseMs?: number;
  providerIntervalMs?: (provider: string) => number;
}

export default function router(pi: ExtensionAPI) {
  installRouter(pi);
}

export function installRouter(pi: ExtensionAPI, options: RouterOptions = {}) {
  const pool = selectModelPool();
  const state = new RuntimeState();
  const cache = cacheAssumptions(pool);
  const outputSamples = new Map<string, number[]>();
  let pendingPrefix: ReturnType<typeof logicalPrefix> | undefined;
  let observedCache: { sessionId: string; model: string; prefix: ReturnType<typeof logicalPrefix>; at: number; read: number } | undefined;
  let submittedInputTokens = 0;
  let finalInputTokens: number | undefined;
  let nextForecast: { model: string; estimate: CallEstimate; rates: ModelPricing; cacheObservedAt?: number } | undefined;
  const now = options.now ?? (() => performance.now());
  const limitMs = options.deadlineMs ?? POLICY.targetLatencyMs;
  const minimumResponseMs = options.minimumResponseMs ??
    Number(process.env.ROUTER_MIN_RESPONSE_MS ?? POLICY.minimumResponseMs);
  if (!Number.isSafeInteger(minimumResponseMs) || minimumResponseMs <= 0 || minimumResponseMs > limitMs) {
    throw new Error("ROUTER_MIN_RESPONSE_MS must be a positive integer within the turn deadline");
  }
  const engineName = process.env.ROUTER_ENGINE || "rules";
  const coordinator = new RoutingCoordinator(createEngine(engineName, pool), pool);
  const trace = new TraceRecorder(process.env.ROUTER_TRACE || "/tmp/router-trace.jsonl");
  const configuredMode = process.env.ROUTER_MODE ??
    (process.env.ROUTER_ENABLED === "false" ? "manual" : "routed");
  if (configuredMode !== "routed" && configuredMode !== "manual" && configuredMode !== "pinned") {
    throw new Error("Invalid ROUTER_MODE");
  }
  let mode: Mode = configuredMode;
  const pin = process.env.ROUTER_PIN_MODEL;
  const pinEffort = process.env.ROUTER_PIN_EFFORT;
  if (mode === "pinned" && (
    !pool.allowed.some(model => modelKey(model) === pin) ||
    !pinEffort || !["off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(pinEffort)
  )) {
    throw new Error("Pinned mode requires an allowlisted model and an explicit thinking level");
  }

  let engineerSelection: Selection | undefined;
  let mutatingSelection = false;
  let transitioning = false;
  let blocked = false;
  let invalidUsage = false;
  let recoveryCharged = false;
  let callId = 0;
  let lastDisplayedReceiptCall = 0;
  let deadline: TurnDeadline | undefined;
  let retryPending = false;
  let providerStartedAt: number | undefined;
  let sessionId: string | undefined;
  let compactionId: string | undefined;
  let subtaskStarting = false;
  let invalidHandoff = false;
  let activeHandoff: SubtaskHandoff | undefined;
  let switches = 0;
  let sessionCost = 0;
  let assistantCost = 0;
  let pinnedAEstimate = 0; // legacy uncached scenario, kept for receipt compatibility
  let pinnedAComponentRepriced = 0;
  let pinnedACalls = 0;
  let pinnedARatesAvailable = true;
  const recentDecisions: DecisionSummary[] = [];
  let pendingSwitchPayloadCheck: number | undefined;
  let lastSwitchLoss: SwitchLoss | null = null;
  let inputTokens = 0;
  let cachedTokens = 0;
  let missingUsage = 0;
  let lastDecision: unknown = null;
  let usageObservations = 0;

  const modelMix: Record<string, number> = {};
  const testCalls = new Set<string>();
  const lastProviderRequest = new Map<string, number>();

  const accountedAuxiliary = new Set<string>();

  function syncAuxiliary(ctx: ExtensionContext) {
    for (const entry of ctx.sessionManager.getEntries()) {
      if ((entry.type !== "usage" && entry.type !== "branch_summary" && entry.type !== "compaction") ||
          accountedAuxiliary.has(entry.id)) continue;
      accountedAuxiliary.add(entry.id);
      const usage = entry.usage;
      const valid = usage && validUsage(usage) && Number.isFinite(sessionCost + usage.cost.total) &&
        Number.isFinite(state.snapshot(pool.frontier).sessionCostUsd + usage.cost.total);
      if (valid && usage) {
        if (mode !== "pinned") state.recordCost(usage.cost.total);
        sessionCost += usage.cost.total;
      } else {
        markInvalidUsage();
        missingUsage++;
      }
      trace.write("auxiliary_usage", {
        sessionId, entryId: entry.id, category: entry.type === "usage" ? entry.kind : entry.type,
        usage: valid ? usage : null,
      });
    }
  }

  function recordPath(path: string) {
    if (state.recordPath(path) && activeHandoff && isProtectedPath(path)) {
      try {
        pi.appendEntry(SUBTASK_PATH, { handoffId: activeHandoff.id, path });
      } catch {
        invalidHandoff = true;
      }
    }
  }

  function markInvalidUsage() {
    const changed = !invalidUsage;
    invalidUsage = true;
    if (changed && mode !== "pinned") {
      try {
        pi.appendEntry(HISTORICAL_USAGE_INVALID);
      } catch {
        invalidHandoff = true;
      }
    }
  }

  function activeToolSchemas() {
    const active = new Set(pi.getActiveTools());
    return pi.getAllTools().filter(tool => active.has(tool.name))
      .map(({ name, description, parameters }) => ({ name, description, parameters }));
  }

  function toolSchemaFingerprint() {
    return contextFingerprint(activeToolSchemas());
  }

  function estimateContextInput(messages: Parameters<typeof estimateTokens>[0][], systemFloor = 0) {
    let system = 0;
    let conversation = 0;
    for (const message of messages) {
      if (message.role === "system") system += estimateTokens(message);
      else conversation += estimateTokens(message);
    }
    return conversation + Math.max(system, systemFloor);
  }

  function logicalSnapshot(ctx: ExtensionContext) {
    return {
      sessionId: ctx.sessionManager.getSessionId(),
      instructions: contextFingerprint(ctx.getSystemPrompt()),
      messages: contextFingerprint(ctx.sessionManager.buildSessionProjection().messages),
      tools: toolSchemaFingerprint(),
    };
  }

  function rememberSelection(ctx: ExtensionContext) {
    if (ctx.model) {
      engineerSelection = { model: ctx.model, effort: ctx.thinkingLevel ?? pi.getThinkingLevel() };
    }
  }

  function block(ctx: ExtensionContext, code: string, reason: string) {
    blocked = true;
    deadline?.stop();
    try {
      trace.write("budget_or_policy_block", { callId, code, reason, mode });
    } finally {
      ctx.abort();
    }
  }

  function eligibleDispatchAt(provider: string, checkedAtMs: number): number {
    const previous = lastProviderRequest.get(provider);
    if (previous === undefined) return checkedAtMs;
    const intervalMs = options.providerIntervalMs?.(provider) ?? pool.providers.find(item => item.provider === provider)?.intervalMs ?? 0;
    return Math.max(checkedAtMs, previous + intervalMs);
  }

  async function paceProvider(provider: string, turn: TurnDeadline, ctx: ExtensionContext) {
    const checkedAtMs = now();
    const eligibleAtMs = eligibleDispatchAt(provider, checkedAtMs);
    if (!hasResponseHeadroom(eligibleAtMs, turn.deadlineAtMs, minimumResponseMs)) {
      block(ctx, "provider_not_ready", "Selected provider cannot dispatch before the deadline");
      return false;
    }
    const waitMs = eligibleAtMs - checkedAtMs;
    if (waitMs > 0) {
      trace.write("rate_limit_wait", { callId, provider, waitMs, reason: "Provider request pacing" });
      if (!await turn.wait(Math.ceil(waitMs))) return false;
    }
    if (!turn.check("before_dispatch")) return false;
    if (!hasResponseHeadroom(now(), turn.deadlineAtMs, minimumResponseMs)) {
      block(ctx, "provider_not_ready", "Remaining response headroom was consumed before dispatch");
      return false;
    }
    return true;
  }

  function finishDeadline() {
    deadline?.stop();
    retryPending = false;
  }

  function receipt() {
    return {
      engine: engineName,
      enabled: mode === "routed",
      mode,
      policyVersion: POLICY.version,
      modelPool: pool.name,
      allowedModels: pool.allowed.map(modelKey),
      pinnedACounterfactualModel: modelKey(pool.frontier),
      calls: callId,
      switches,
      modelMix,
      reportedCostUsd: sessionCost,
      taskCostUsd: mode === "pinned" ? null : state.snapshot(pool.frontier).sessionCostUsd,
      // Legacy field (receipts before policy 2.5.0): uncached scenario at A's input rate. See pinnedAEstimate.
      pinnedAEstimatedCostUsd: pinnedAEstimate,
      pinnedAEstimate: buildPinnedAEstimate(modelKey(pool.frontier), pinnedAComponentRepriced, pinnedAEstimate,
        assistantCost, pinnedACalls, pinnedARatesAvailable),
      reportedAssistantUsageCostUsd: assistantCost,
      missingUsage,
      usageAccountingIncomplete: invalidUsage,
      assistantUsageObservations: usageObservations,
      lastDecision,
      cacheAssumptions: cache,
      latencyPolicy: { deadlineMs: limitMs, minimumResponseMs },
      estimatedBudgetRemainingUsd: mode === "routed" && !invalidUsage
        ? Math.max(0, POLICY.sessionCostCeilingUsd - state.snapshot(pool.frontier).sessionCostUsd) : null,
      // Legacy field: uncached scenario minus reported cost. An estimate, never a measured saving.
      estimatedCounterfactualDifferenceUsd: inputTokens > 0 ? pinnedAEstimate - assistantCost : null,
      forecastVersion: FORECAST_VERSION,
      cacheHitRate: inputTokens > 0
        ? cachedTokens / inputTokens
        : null,
    };
  }

  pi.on("session_start", (event, ctx) => {
    const startedSessionId = ctx.sessionManager.getSessionId();
    if (sessionId === startedSessionId) return;
    sessionId = startedSessionId;
    for (const entry of ctx.sessionManager.getEntries()) accountedAuxiliary.add(entry.id);
    try {
      const handoff = readHandoff(ctx, {
        allowFork: event.reason === "fork" || Boolean(ctx.sessionManager.getHeader()?.parentSession),
        initializing: event.reason === "new",
      });
      if (mode !== "pinned") {
        rememberSelection(ctx);
        const restored = restoreBranch(ctx.sessionManager.getBranch(), handoff?.costUsd, handoff?.id);
        state.recordCost(restored.costUsd);
        invalidUsage = Boolean(handoff?.invalidUsage || restored.invalidEntryIds.length);
        for (const path of [...(handoff?.paths ?? []), ...restored.paths]) state.recordPath(path);
        compactionId = restored.compactionId;
        activeHandoff = handoff;
        if (restored.invalidEntryIds.length) {
          trace.write("historical_usage_invalid", { sessionId, entryIds: restored.invalidEntryIds });
        }
        if (handoff && event.reason === "new") {
          state.recordFreshSubtask();
          mode = "routed";
          pi.appendEntry(SUBTASK_READY, handoff.id);
          trace.write("fresh_subtask", {
            sessionId, parentSessionId: handoff.parentId, handoffId: handoff.id,
            inheritedCostUsd: handoff.costUsd, cacheAssumptionsReset: true,
          });
        }
      }
    } catch {
      invalidHandoff = true;
      trace.write("subtask_initialization_failed", { sessionId, stage: "session_start" });
    }
    trace.write("session_start", { sessionId, cacheWarmingVeto: process.env.ROUTER_BENCHMARK === "1" || pool.name === "recovery", ...receipt() });
  });

  pi.on("session_tree", (_event, ctx) => {
    observedCache = undefined;
    state.invalidatePrefix();
    syncAuxiliary(ctx);
  });

  pi.on("cache_warming_decision", () => {
    if (process.env.ROUTER_BENCHMARK === "1" || pool.name === "recovery") return { action: "stop" };
  });

  pi.on("model_select", (_event, ctx) => {
    if (mode !== "pinned") { state.invalidatePrefix(); observedCache = undefined; }
    if (mode !== "pinned" && !mutatingSelection && !transitioning) rememberSelection(ctx);
  });

  pi.on("thinking_level_select", (event) => {
    if (mode !== "pinned" && !mutatingSelection && !transitioning && engineerSelection) {
      engineerSelection.effort = event.level;
    }
  });

  function recoveryConfigurationValid(ctx: ExtensionContext): boolean {
    return pool.name === "original" || pool.allowed.every(ref => {
      const model = ctx.modelRegistry.find(ref.provider, ref.id);
      return !!model && recoveryRegistryIsSafe(pool, model);
    });
  }

  // Pi 1.8.0 sends compaction and branch-summary requests outside before_provider_request.
  // They inherit the model-configured OpenRouter routing, but the router cannot verify their
  // payload, pace them or see their cost before dispatch, so recovery still vetoes them.
  function vetoRecoverySummary(source: "compaction" | "tree_summary") {
    if (pool.name !== "recovery") return;
    trace.write("budget_or_policy_block", {
      callId, sessionId, modelPool: pool.name, code: "recovery_summary_vetoed", source,
      reason: "Recovery summary requests bypass the zero-price request guard",
    });
    return { cancel: true };
  }

  pi.on("session_before_compact", () => vetoRecoverySummary("compaction"));
  pi.on("session_before_tree", event => {
    if (event.preparation.userWantsSummary) return vetoRecoverySummary("tree_summary");
  });

  function matchesPin(ctx: ExtensionContext): boolean {
    return !!ctx.model && modelKey(ctx.model) === pin && ctx.thinkingLevel === pinEffort;
  }

  pi.on("before_agent_start", event => {
    if (mode !== "routed") return;
    // Pi emits turn_start before persisting the prompt that initiated this run.
    submittedInputTokens = event.messageType === "user"
      ? estimateTokens({ role: "user", content: [{ type: "text", text: event.prompt }, ...(event.images ?? [])], timestamp: 0 })
      : estimateTokens(event.message);
  });

  pi.on("turn_start", async (_event, ctx) => {
    const newSubmittedTokens = submittedInputTokens;
    submittedInputTokens = 0;
    syncAuxiliary(ctx);
    callId++;
    blocked = false;
    providerStartedAt = undefined;
    pendingPrefix = undefined;
    finalInputTokens = undefined;
    nextForecast = undefined;
    if (invalidHandoff) {
      block(ctx, "subtask_initialization", "Subtask routing state could not be initialized");
      return;
    }
    if (transitioning) {
      block(ctx, "mode_transition", "Routing mode transition in progress");
      return;
    }
    if (!recoveryConfigurationValid(ctx)) {
      block(ctx, "recovery_registry_mismatch", "Recovery requires the selected endpoints and explicit zero registry tariffs");
      return;
    }
    if (recoveryCharged) {
      block(ctx, "recovery_nonzero_usage", "Recovery stopped after a nonzero reported cost");
      return;
    }
    if (mode === "pinned") {
      if (!matchesPin(ctx)) {
        block(ctx, "pin_mismatch", "Active model or thinking level differs from the benchmark pin");
      } else {
        trace.write("routing_disabled", { callId, mode, model: pin, effort: pinEffort });
      }
      return;
    }

    let turn: TurnDeadline | undefined;
    if (mode === "routed") {
      if (!retryPending || !deadline?.active) {
        finishDeadline();
        const turnId = callId;
        deadline = new TurnDeadline(limitMs, now, (stage, elapsedMs) => {
          blocked = true;
          try {
            trace.write("turn_timeout", { callId, turnId, stage, elapsedMs, limitMs });
          } finally {
            ctx.abort();
          }
        });
      }
      retryPending = false;
      deadline.bind(ctx.signal);
      turn = deadline;
    }

    const current = pool.allowed.find(
      model => model.provider === ctx.model?.provider && model.id === ctx.model?.id
    );
    if (!current) {
      block(ctx, "active_model", "Current model is missing or outside the allowlist");
      return;
    }

    if (!engineerSelection) rememberSelection(ctx);
    if (mode === "manual") {
      if (current.tier !== POLICY.minimumProtectedTier && state.snapshot(current).touchedPaths.some(isProtectedPath)) {
        block(ctx, "protected_path", "Select the frontier model for protected work");
      } else {
        trace.write("routing_disabled", { callId, mode, model: modelKey(current) });
      }
      return;
    }

    if (!turn || !turn.check("admission")) return;
    if (invalidUsage) {
      block(ctx, "invalid_usage", "Session usage could not be reconciled");
      return;
    }

    try {
      const pricing: Record<string, ModelPricing> = {};
      const writeTariffSource: Record<string, string> = {};

      for (const ref of pool.allowed) {
        const model = ctx.modelRegistry.find(
          ref.provider,
          ref.id
        );

        if (model) {
          try {
            pricing[modelKey(ref)] = fromRegistryCost(model.cost, cache[modelKey(ref)]?.ttlMs ?? 0, true);
            writeTariffSource[modelKey(ref)] = model.cost.cacheWrite === undefined ? "missing: input tariff fallback" : "registry";
          } catch {
            block(ctx, "invalid_pricing", `Invalid registry pricing for ${modelKey(ref)}`);
            return;
          }
        }
      }

      const signals = state.snapshot(current);
      const projection = ctx.sessionManager.buildSessionProjection().messages;
      const system = ctx.getSystemPrompt();
      pendingPrefix = logicalPrefix(system, toolSchemaFingerprint(), projection);
      const systemFloor = Math.ceil(system.length / 4) + Math.ceil(JSON.stringify(activeToolSchemas()).length / 4);
      const localInputTokens = estimateContextInput(projection, systemFloor) + newSubmittedTokens;
      const piContextTokens = ctx.getContextUsage()?.tokens ?? null;
      // These are overlapping estimates of the whole request, not disjoint charges.
      const contextTokens = Math.max(localInputTokens, piContextTokens ?? 0, signals.estimatedPrefixTokens);
      const currentKey = modelKey(current);
      const cacheMatch = observedCache?.sessionId === sessionId && observedCache?.model === currentKey &&
        !!observedCache && matchesPrefix(observedCache.prefix, pendingPrefix);
      const modeledReuse = cacheMatch && observedCache ? Math.min(contextTokens, observedCache.read) : 0;
      const modeledAge = cacheMatch && observedCache ? now() - observedCache.at : null;
      const forecasts = Object.fromEntries(pool.allowed.map(ref => {
        const key = modelKey(ref);
        return [key, forecastOutput(outputSamples.get(key) ?? [])];
      }));
      const decision = await coordinator.decide({
        signals: { ...signals, estimatedPrefixTokens: modeledReuse, millisecondsSinceLastCall: modeledAge },
        pricing,
        newInputTokens: contextTokens - modeledReuse,
        expectedOutputTokens: forecasts[currentKey]!.tokens,
        outputByModel: Object.fromEntries(Object.entries(forecasts).map(([key, value]) => [key, value.tokens])),
        dispatchWindow: () => {
          const checkedAtMs = now();
          return {
            checkedAtMs,
            deadlineAtMs: turn.deadlineAtMs,
            minimumResponseMs,
            eligibleAtMs: Object.fromEntries(pool.allowed.map(({ provider }) =>
              [provider, eligibleDispatchAt(provider, checkedAtMs)]
            )),
          };
        },
      });

      if (!turn.check("routing") || transitioning) return;

      lastDecision = { callId, action: decision.action, reason: decision.reason, selectedModel: modelKey(decision.selectedModel) };
      recentDecisions.push({
        callId, action: decision.action, fromModel: modelKey(current), selectedModel: modelKey(decision.selectedModel),
        effort: decision.plannedEffort, engine: decision.engine,
        engineProposal: `${modelKey(decision.proposed.model)} at ${decision.proposed.effort} (confidence ${decision.proposed.confidence}: ${decision.proposed.reason})`,
        reason: decision.reason, appliedRules: decision.policy.appliedRules,
        stayUsd: decision.alternative?.stayUsd ?? decision.economics?.stay.totalUsd ?? null,
        alternativeModel: decision.alternative?.model ?? null,
        alternativeUsd: decision.alternative?.switchUsd ?? null,
        alternativeUnavailableReason: decision.alternative?.unavailableReason ?? (decision.alternative ? null : "decision blocked before pricing"),
        switchPermitted: decision.alternative?.switchPermitted ?? null,
        alternativeRules: decision.alternative?.policyRules ?? [],
        reportedCostUsd: null,
      });
      if (recentDecisions.length > 5) recentDecisions.shift();
      trace.write("decision", {
        callId, sessionId, compactionId, modelPool: pool.name, taskId: process.env.ROUTER_TASK_ID ?? null,
        signals,
        pricing,
        forecast: { version: FORECAST_VERSION, policyVersion: POLICY.version, pricingSource: "Pi model registry",
          totalInputTokens: contextTokens, localInputTokens, piContextTokens, modeledReuse, modeledAge, cacheMatch, cache, outputs: forecasts, writeTariffSource },
        decision,
      });

      if (decision.action === "block") {
        block(ctx, decision.blockCode, decision.reason);
        return;
      }

      const selectedKey = modelKey(decision.selectedModel);
      const estimate = decision.action === "switch" ? decision.economics?.switch : decision.economics?.stay;
      if (estimate && pricing[selectedKey]) {
        nextForecast = { model: selectedKey, estimate, rates: pricing[selectedKey],
          cacheObservedAt: cacheMatch ? observedCache?.at : undefined };
      }
      mutatingSelection = true;
      let beforeSwitch: ReturnType<typeof logicalSnapshot> | undefined;
      try {
        if (decision.action === "switch") {
          beforeSwitch = logicalSnapshot(ctx);
          const selected = ctx.modelRegistry.find(decision.selectedModel.provider, decision.selectedModel.id);
          const loss: SwitchLoss | null = selected
            ? switchLoss(ctx.sessionManager.buildSessionProjection().messages, selected, signals.estimatedPrefixTokens)
            : null;
          lastSwitchLoss = loss;
          let success = false;
          let failure: "unavailable" | "rejected" | "exception" = "unavailable";
          if (selected) {
            try {
              success = await pi.setModel(selected);
              failure = "rejected";
            } catch {
              failure = "exception";
            }
          }
          trace.write("switch_result", {
            callId,
            requestedModel: modelKey(decision.selectedModel),
            success,
            ...(success ? {} : { failure }),
          });
          if (success) state.invalidatePrefix();
          if (!turn.check("model_selection") || transitioning) return;
          if (!success) {
            block(ctx, "model_change", `Model change failed: ${failure}`);
            return;
          }
          switches++;
        }

        if (decision.plannedEffort !== null) pi.setThinkingLevel(decision.plannedEffort);
        if (beforeSwitch) {
          const after = logicalSnapshot(ctx);
          const preserved = verifyContextIntegrity(contextFingerprint(beforeSwitch), contextFingerprint(after));
          trace.write("switch_context", {
            callId, before: beforeSwitch, after, preserved, lost: lastSwitchLoss,
            requestedModel: modelKey(decision.selectedModel), requestedEffort: decision.plannedEffort,
            effectiveModel: ctx.model ? modelKey(ctx.model) : null, effectiveEffort: pi.getThinkingLevel(),
          });
          if (!preserved) {
            block(ctx, "context_changed", "Logical context changed during model selection");
            return;
          }
          pendingSwitchPayloadCheck = callId;
        }
        if (turn.check("thinking_selection")) {
          trace.write("decision_applied", {
            callId,
            model: ctx.model ? modelKey(ctx.model) : null,
            effectiveEffort: pi.getThinkingLevel(),
          });
        }
      } finally {
        mutatingSelection = false;
      }
    } catch {
      if (turn.check("routing") && !transitioning) {
        block(ctx, "routing_error", "Routing could not validate pricing or apply the decision");
      }
    }
  });

  pi.on("context_with_system", (event, ctx) => {
    if (nextForecast) finalInputTokens = estimateContextInput(event.messages);
    if (pendingPrefix) {
      // Reuse only the logical prefix seen both at admission and at Pi’s final context hook.
      const finalPrefix = logicalPrefix(ctx.getSystemPrompt(), toolSchemaFingerprint(), event.messages);
      if (!matchesPrefix(pendingPrefix, finalPrefix)) pendingPrefix = undefined;
    }
    trace.write("context", {
      callId,
      sessionId,
      compactionId,
      messageCount: event.messages.length,
      toolSchemaFingerprint: toolSchemaFingerprint(),
      fingerprint: contextFingerprint(event.messages),
      mutation: "none",
    });

    // Do not return replacement messages.
  });

  pi.on("before_provider_request", async (event, ctx) => {
    if (blocked || transitioning || ctx.signal?.aborted) return;
    if (mode === "pinned" && !matchesPin(ctx)) {
      block(ctx, "pin_mismatch", "Benchmark pin changed before dispatch");
      return;
    }
    const payload = event.payload;
    if (pool.name === "recovery") {
      // Verify only. The zero-price, no-fallback routing is applied by Pi from model configuration
      // (models.json modelOverrides.compat.openRouterRouting); the router never rewrites the request.
      const model = ctx.model;
      const routing = model ? requiredOpenRouterRouting(pool, model) : undefined;
      if (!model || !recoveryRegistryIsSafe(pool, model) || !recoveryConfigurationValid(ctx) ||
          !payload || typeof payload !== "object" ||
          !("model" in payload) || payload.model !== model.id || "models" in payload ||
          (routing && !openRouterRoutingSatisfies(routing, "provider" in payload ? payload.provider : undefined))) {
        block(ctx, "recovery_request_mismatch", "Recovery request diverged from the configured zero-price model, routing or endpoint");
        return;
      }
    }
    const fingerprint = contextFingerprint(payload);
    const turn = deadline;
    if (mode === "routed" && turn?.active) {
      if (!turn.check("before_dispatch")) return;
      if (ctx.model && !await paceProvider(ctx.model.provider, turn, ctx)) return;
      if (transitioning || ctx.signal?.aborted || !turn.check("before_dispatch")) return;
      if (nextForecast) {
        const { model, estimate, rates, cacheObservedAt } = nextForecast;
        const admittedInput = estimate.uncachedInputTokens + estimate.cachedReadTokens + estimate.cacheWriteTokens;
        const revisedInput = Math.max(admittedInput, finalInputTokens ?? 0);
        const cacheStillEligible = pendingPrefix && cacheObservedAt !== undefined &&
          now() - cacheObservedAt < rates.cacheTtlMs;
        const revisedRead = cacheStillEligible ? estimate.cachedReadTokens : 0;
        if (revisedInput !== admittedInput || revisedRead !== estimate.cachedReadTokens) {
          const revised = estimateCall(rates, revisedRead, estimate.cacheWriteTokens,
            revisedInput - revisedRead - estimate.cacheWriteTokens, estimate.outputTokens);
          trace.write("dispatch_reprice", {
            callId, sessionId, model, admitted: estimate, revised, finalInputTokens,
            cacheStillEligible: !!cacheStillEligible, sessionCostUsd: sessionCost,
          });
          nextForecast = { ...nextForecast, estimate: revised };
          if (sessionCost + revised.totalUsd > POLICY.sessionCostCeilingUsd) {
            block(ctx, "projected_budget", "Final context exceeds the estimated session budget");
            return;
          }
        }
      }
    }
    const startedAt = now();
    if (ctx.model && mode !== "pinned") lastProviderRequest.set(ctx.model.provider, startedAt);
    providerStartedAt = startedAt;
    trace.write("provider_request", {
      callId,
      model: ctx.model ? modelKey(ctx.model) : null,
      effort: ctx.thinkingLevel ?? null,
      sessionId, compactionId,
      dispatchEvidence: "payload_handoff",
      modelPool: pool.name,
      fingerprint,
      mutation: "none",
      ...(pendingSwitchPayloadCheck === callId ? { firstRequestAfterSwitch: payloadReasoningFields(payload) } : {}),
    });
    if (pendingSwitchPayloadCheck === callId) pendingSwitchPayloadCheck = undefined;
  });

  pi.on("tool_call", (event, ctx) => {
    if (blocked || transitioning || ctx.signal?.aborted) {
      return { block: true, reason: "Router blocked further tool execution", terminate: true };
    }
    if (mode === "pinned") return;

    const input = event.input as Record<string, unknown>;
    if (typeof input.path === "string") recordPath(input.path);
    if (typeof input.command === "string") {
      if (/\b(pytest|vitest|jest|npm test|go test|cargo test)\b/.test(input.command)) {
        testCalls.add(event.toolCallId);
      }
      for (const path of protectedShellPaths(input.command)) recordPath(path);
    }

    const current = pool.allowed.find(
      model => model.provider === ctx.model?.provider && model.id === ctx.model?.id
    );
    if (!current || (
      current.tier !== POLICY.minimumProtectedTier &&
      state.snapshot(current).touchedPaths.some(isProtectedPath)
    )) {
      testCalls.delete(event.toolCallId);
      trace.write("tool_policy_block", { callId, tool: event.toolName, rule: current ? "P02" : "P01" });
      return { block: true, reason: "Protected work requires an allowlisted frontier model" };
    }
  });

  pi.on("tool_execution_end", event => {
    const isTest = testCalls.delete(event.toolCallId);

    if (mode !== "pinned") state.recordToolResult(event.isError, isTest);

    trace.write("tool_outcome", {
      callId, sessionId,
      tool: event.toolName,
      isTest,
      failed: event.isError,
      durationMs: event.durationMs ?? null,
    });
  });

  pi.on("message_end", (event, ctx) => {
    if (event.message.role !== "assistant") return;

    const message = event.message;
    if (deadline?.active) {
      deadline.check("assistant_completion");
      retryPending = deadline.active && message.stopReason === "error";
      if (!retryPending) finishDeadline();
    }

    if (message.stopReason === "error") {
      const recoverableSignal = mode === "routed" && !blocked;
      if (mode !== "pinned" && !blocked) state.recordToolResult(true);

      trace.write("provider_failure", {
        callId,
        model: `${message.provider}/${message.model}`,
        recoverySignal: recoverableSignal ? "increment_failure_counter" : null,
      });
    }

    const usage = message.usage;
    if (!validUsage(usage) || !Number.isFinite(sessionCost + usage.cost.total) ||
        !Number.isFinite(state.snapshot(pool.frontier).sessionCostUsd + usage.cost.total)) {
      markInvalidUsage();
      missingUsage++;
      trace.write("invalid_usage", { callId, model: `${message.provider}/${message.model}` });
      if (mode === "routed" && !blocked) block(ctx, "invalid_usage", "Pi reported invalid usage");
      return;
    }
    const prefix = usage.input + usage.cacheRead + usage.cacheWrite;
    if (mode !== "pinned" && !blocked && message.stopReason !== "aborted" && message.stopReason !== "error") {
      state.recordUsage(prefix, usage.cost.total);
    } else if (mode !== "pinned") {
      state.recordCost(usage.cost.total);
    }

    sessionCost += usage.cost.total;
    assistantCost += usage.cost.total;
    usageObservations++;
    inputTokens += prefix;
    cachedTokens += usage.cacheRead;

    const key = `${message.provider}/${message.model}`;
    const successful = !blocked && providerStartedAt !== undefined &&
      message.stopReason !== "error" && message.stopReason !== "aborted";
    if (successful) {
      outputSamples.set(key, [...(outputSamples.get(key) ?? []), usage.output].slice(-8));
      if (pendingPrefix && sessionId) {
        observedCache = { sessionId, model: key, prefix: pendingPrefix, at: providerStartedAt!, read: usage.cacheRead };
      }
    }
    if (!successful) observedCache = undefined;
    const reconciliation = successful && nextForecast?.model === key
      ? forecastError(nextForecast.estimate, nextForecast.rates, usage) : null;
    modelMix[key] = (modelMix[key] ?? 0) + 1;

    const frontier = ctx.modelRegistry.find(
      pool.frontier.provider,
      pool.frontier.id
    );

    if (frontier) {
      const repriced = repriceAtA(usage, frontier.cost);
      pinnedAEstimate += repriced.uncachedScenarioUsd;
      pinnedAComponentRepriced += repriced.componentRepricedUsd;
      pinnedACalls++;
    } else {
      pinnedARatesAvailable = false;
    }
    const summary = recentDecisions.find(item => item.callId === callId);
    if (summary) summary.reportedCostUsd = (summary.reportedCostUsd ?? 0) + usage.cost.total;

    const providerLatencyMs = providerStartedAt === undefined ? null : now() - providerStartedAt;
    trace.write("usage", {
      callId, sessionId, compactionId,
      model: key,
      usage,
      reconciliation,
      mode,
      latencyMs: providerLatencyMs,
      providerLatencyMs,
      turnElapsedMs: mode === "routed" ? deadline?.elapsedMs ?? null : null,
      effort: message.thinkingLevel ?? ctx.thinkingLevel ?? null,
      stopReason: message.stopReason,
    });
    if (pool.name === "recovery" && usage.cost.total > 0) {
      recoveryCharged = true;
      markInvalidUsage();
      if (!blocked) block(ctx, "recovery_nonzero_usage", "Recovery returned nonzero reported cost");
    }
  });

  pi.on("agent_settled", (_event, ctx) => {
    submittedInputTokens = 0;
    syncAuxiliary(ctx);
    finishDeadline();
    testCalls.clear();
    if (ctx.mode === "tui" && ctx.hasUI && callId > lastDisplayedReceiptCall) {
      lastDisplayedReceiptCall = callId;
      const summary = receipt();
      ctx.ui.notify(describeTaskReceipt(summary.reportedCostUsd, summary.pinnedAEstimate,
        summary.usageAccountingIncomplete || summary.missingUsage > 0), "info");
    }
  });

  pi.on("session_compact", (event, ctx) => {
    state.recordCompaction();
    observedCache = undefined;
    // Pi's manual compaction event can point to an older entry with identical summary text.
    const entry = ctx?.sessionManager.getBranch().slice().reverse().find(item => item.type === "compaction")
      ?? event?.compactionEntry;
    compactionId = entry?.id;
    const usage = entry?.usage;
    const cost = usage?.cost?.total;
    if (ctx) syncAuxiliary(ctx);

    trace.write("compaction", {
      callId, sessionId, compactionId,
      firstKeptEntryId: entry?.firstKeptEntryId,
      reason: event?.reason,
      reportedCostUsd: cost ?? null,
      cacheAssumptionsReset: true,
    });
  });

  pi.registerCommand("route-subtask", {
    description: "Start a fresh session from a written subtask specification",

    handler: async (args, ctx) => {
      if (mode !== "routed" || blocked || transitioning || subtaskStarting || invalidHandoff) {
        ctx.ui.notify("Routing unavailable", "error");
        return;
      }

      let spec;
      try {
        spec = parseSubtaskSpec(JSON.parse(readFileSync(args.trim(), "utf8")));
      } catch {
        trace.write("subtask_rejected", { sessionId, reason: "invalid_specification" });
        ctx.ui.notify("Could not read a valid subtask specification", "error");
        return;
      }

      const prompt = buildSubtaskPrompt(spec);
      subtaskStarting = true;
      let childId: string | undefined;
      let sendStarted = false;
      const id = randomUUID();
      try {
        await ctx.waitForIdle();
        if (mode !== "routed" || blocked || transitioning || !ctx.isIdle()) {
          ctx.ui.notify("Subtask requires an idle routed session", "error");
          return;
        }
        const parentId = ctx.sessionManager.getSessionId();
        const parent = state.snapshot(pool.frontier);
        const paths = [...new Set([...parent.touchedPaths.filter(isProtectedPath), ...spec.relevantFiles])];
        trace.write("subtask_requested", {
          sessionId: parentId, handoffId: id, specificationHash: contextFingerprint(spec),
          // Counts only: the spec's text and file names stay out of the trace.
          specification: {
            fields: ["objective", "constraints", "relevantFiles", "acceptanceCriteria"],
            objectiveCharacters: spec.objective.length, constraints: spec.constraints.length,
            relevantFiles: spec.relevantFiles.length,
            protectedRelevantFiles: spec.relevantFiles.filter(isProtectedPath).length,
            acceptanceCriteria: spec.acceptanceCriteria.length, promptCharacters: prompt.length,
          },
          inherited: {
            costUsd: parent.sessionCostUsd, invalidUsage, paths: paths.length,
            protectedPaths: paths.filter(isProtectedPath).length,
          },
          excludedFromChild: {
            parentMessages: ctx.sessionManager.buildSessionProjection().messages.length,
            parentPrefixTokens: parent.estimatedPrefixTokens,
            content: "parent transcript, thinking, tool results and model history",
          },
          childStartsCold: true,
        });
        const result = await ctx.newSession({
          parentSession: ctx.sessionManager.getSessionFile(),
          setup: async manager => {
            childId = manager.getSessionId();
            if (childId === parentId) throw new Error("Pi did not create a distinct child session");
            const handoff: SubtaskHandoff = {
              id, parentId, childId, costUsd: parent.sessionCostUsd, invalidUsage, paths,
            };
            manager.appendCustomEntry(SUBTASK_ENTRY, handoff);
          },
          withSession: async freshCtx => {
            if (readHandoff(freshCtx)?.id !== id) {
              throw new Error("Child router did not acknowledge the handoff");
            }
            if (sendStarted) return;
            sendStarted = true;
            await freshCtx.sendUserMessage(prompt, { expandPromptTemplates: false });
            trace.write("subtask_delivered", { sessionId: childId, parentSessionId: parentId, handoffId: id });
          },
        });
        if (result.cancelled) trace.write("subtask_cancelled", { sessionId: parentId, handoffId: id });
      } catch {
        // Session replacement can invalidate the parent context before this callback returns.
        trace.write("subtask_initialization_failed", { sessionId: childId ?? sessionId, handoffId: id });
      } finally {
        subtaskStarting = false;
      }
    },
  });

  pi.registerCommand("route", {
    description: "Inspect or control model routing",
    handler: async (args, ctx) => {
      const command = args.trim();

      if (command === "off" || command === "on") {
        if (mode === "pinned" || transitioning || subtaskStarting) {
          trace.write("mode_change_rejected", { command, mode, reason: mode === "pinned" ? "benchmark_pin" : "transition_pending" });
          ctx.ui.notify("Routing mode is locked or already changing", "error");
          return;
        }

        const requestedMode = command === "off" ? "manual" : "routed";
        if (requestedMode !== mode) {
          transitioning = true;
          let activeRunAbortRequested = false;
          try {
            let selection: Selection | undefined;
            if (requestedMode === "manual") {
              if (!engineerSelection) rememberSelection(ctx);
              const saved = engineerSelection;
              const model = saved && ctx.modelRegistry.find(saved.model.provider, saved.model.id);
              if (!saved || !model || !ctx.modelRegistry.hasConfiguredAuth(model) ||
                  (model.reasoning === false && saved.effort !== "off")) {
                trace.write("mode_change_failed", {
                  command, mode, reason: "manual_selection_unavailable", activeRunAbortRequested,
                });
                ctx.ui.notify("The saved manual model or effort is unavailable. Routing mode is unchanged.", "error");
                return;
              }
              selection = { model, effort: saved.effort };
            }
            if (!ctx.isIdle()) {
              finishDeadline();
              activeRunAbortRequested = true;
              ctx.abort();
            }
            await ctx.waitForIdle();
            if (!ctx.isIdle()) {
              trace.write("mode_change_failed", { command, mode, reason: "session_not_idle", activeRunAbortRequested });
              ctx.ui.notify("Routing mode could not change while Pi is active", "error");
              return;
            }
            blocked = false;
            if (selection) {
              mutatingSelection = true;
              try {
                if ((!ctx.model || modelKey(ctx.model) !== modelKey(selection.model)) &&
                    !await pi.setModel(selection.model)) {
                  throw new Error("Pi rejected restoration");
                }
                if (pi.getThinkingLevel() !== selection.effort) {
                  pi.setThinkingLevel(selection.effort);
                  if (pi.getThinkingLevel() !== selection.effort) throw new Error("Restored effort unavailable");
                }
              } catch {
                trace.write("mode_change_failed", {
                  command, mode, reason: "selection_restoration_failed", activeRunAbortRequested,
                  model: ctx.model ? modelKey(ctx.model) : null,
                  effort: ctx.thinkingLevel ?? null,
                });
                ctx.ui.notify(activeRunAbortRequested
                  ? "Active work was interrupted. Routing remains enabled because manual restoration failed."
                  : "Routing remains enabled because Pi could not restore the manual selection", "error");
                return;
              } finally {
                mutatingSelection = false;
              }
            } else if (requestedMode === "routed") {
              rememberSelection(ctx);
            }
            mode = requestedMode;
          } finally {
            transitioning = false;
          }
        }
      }

      const status = receipt();
      const explanation = describeStatus({
        mode, policyVersion: POLICY.version, engine: engineName,
        model: ctx.model ? modelKey(ctx.model) : null, effort: ctx.thinkingLevel ?? pi.getThinkingLevel(),
        decisions: recentDecisions, calls: callId, switches, modelMix, reportedCostUsd: sessionCost,
        cacheHitRate: status.cacheHitRate, budgetRemainingUsd: status.estimatedBudgetRemainingUsd,
        pinnedA: status.pinnedAEstimate,
        manualSelection: engineerSelection ? `${modelKey(engineerSelection.model)} at ${engineerSelection.effort} effort` : null,
      });
      trace.write("route_command", {
        command,
        ...status,
        model: ctx.model ? modelKey(ctx.model) : null,
        effort: ctx.thinkingLevel ?? null,
        explanation,
      });

      ctx.ui.notify(explanation, "info");
    },
  });

  pi.on("session_shutdown", (_event, ctx) => {
    if (ctx) syncAuxiliary(ctx);
    finishDeadline();
    trace.write("receipt", { sessionId, ...receipt() });
  });
}
