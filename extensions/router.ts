import { readFileSync } from "node:fs";
import { buildSubtaskPrompt } from
  "../src/context/integrity.ts";
import type { SubtaskSpec } from
  "../src/context/integrity.ts";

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

import { fromRegistryCost } from
  "../src/economics/provider-pricing.ts";

import { TraceRecorder } from
  "../src/observability/trace.ts";

import {
  ALLOWED_MODELS,
  FRONTIER_MODEL,
  modelKey,
} from "../src/models.ts";

import type { ModelPricing } from
  "../src/economics/estimator.ts";

import { POLICY } from "../src/policy/config.ts";
import { isProtectedPath, protectedShellPaths } from "../src/policy/enforce.ts";
import { TurnDeadline } from "../src/routing/turn-deadline.ts";

type Mode = "routed" | "manual" | "pinned";
type Selection = {
  model: NonNullable<ExtensionContext["model"]>;
  effort: ReturnType<ExtensionAPI["getThinkingLevel"]>;
};

interface RouterOptions {
  now?: () => number;
  deadlineMs?: number;
  minimumResponseMs?: number;
  providerIntervalMs?: (provider: string) => number;
}

const providerIntervalMs = (provider: string) =>
  provider === "google" ? 13000 : provider === "groq" ? 65000 : 0;

export default function router(pi: ExtensionAPI) {
  installRouter(pi);
}

export function installRouter(pi: ExtensionAPI, options: RouterOptions = {}) {
  const state = new RuntimeState();
  const now = options.now ?? (() => performance.now());
  const limitMs = options.deadlineMs ?? POLICY.targetLatencyMs;
  const minimumResponseMs = options.minimumResponseMs ??
    Number(process.env.ROUTER_MIN_RESPONSE_MS ?? POLICY.minimumResponseMs);
  if (!Number.isSafeInteger(minimumResponseMs) || minimumResponseMs <= 0 || minimumResponseMs > limitMs) {
    throw new Error("ROUTER_MIN_RESPONSE_MS must be a positive integer within the turn deadline");
  }
  const engineName = process.env.ROUTER_ENGINE || "rules";
  const coordinator = new RoutingCoordinator(createEngine(engineName));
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
    !ALLOWED_MODELS.some(model => modelKey(model) === pin) ||
    !pinEffort || !["off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(pinEffort)
  )) {
    throw new Error("Pinned mode requires an allowlisted model and an explicit thinking level");
  }

  let engineerSelection: Selection | undefined;
  let mutatingSelection = false;
  let transitioning = false;
  let blocked = false;
  let invalidUsage = false;
  let callId = 0;
  let deadline: TurnDeadline | undefined;
  let retryPending = false;
  let providerStartedAt: number | undefined;
  let switches = 0;
  let sessionCost = 0;
  let pinnedAEstimate = 0;
  let inputTokens = 0;
  let cachedTokens = 0;

  const modelMix: Record<string, number> = {};
  const testCalls = new Set<string>();
  const lastProviderRequest = new Map<string, number>();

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
    const intervalMs = (options.providerIntervalMs ?? providerIntervalMs)(provider);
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
      calls: callId,
      switches,
      modelMix,
      reportedCostUsd: sessionCost,
      pinnedAEstimatedCostUsd: pinnedAEstimate,
      cacheHitRate: inputTokens > 0
        ? cachedTokens / inputTokens
        : null,
    };
  }

  pi.on("session_start", (_event, ctx) => {
    if (mode !== "pinned") rememberSelection(ctx);
    trace.write("session_start", receipt());
  });

  pi.on("model_select", (_event, ctx) => {
    if (mode !== "pinned" && !mutatingSelection && !transitioning) rememberSelection(ctx);
  });

  pi.on("thinking_level_select", (event) => {
    if (mode !== "pinned" && !mutatingSelection && !transitioning && engineerSelection) {
      engineerSelection.effort = event.level;
    }
  });

  function matchesPin(ctx: ExtensionContext): boolean {
    return !!ctx.model && modelKey(ctx.model) === pin && ctx.thinkingLevel === pinEffort;
  }

  pi.on("turn_start", async (_event, ctx) => {
    callId++;
    blocked = false;
    providerStartedAt = undefined;
    if (transitioning) {
      block(ctx, "mode_transition", "Routing mode transition in progress");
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

    const current = ALLOWED_MODELS.find(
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

      for (const ref of ALLOWED_MODELS) {
        const model = ctx.modelRegistry.find(
          ref.provider,
          ref.id
        );

        if (model) {
          try {
            pricing[modelKey(ref)] = fromRegistryCost(model.cost);
          } catch {
            block(ctx, "invalid_pricing", `Invalid registry pricing for ${modelKey(ref)}`);
            return;
          }
        }
      }

      const signals = state.snapshot(current);

      const systemTokens = Math.ceil(
        ctx.getSystemPrompt().length / 4
      );

      const contextTokens = Math.max(
        systemTokens,
        ctx.getContextUsage()?.tokens ?? 0,
        signals.estimatedPrefixTokens
      );

      const decision = await coordinator.decide({
        signals,
        pricing,
        newInputTokens: Math.max(
          0,
          contextTokens - signals.estimatedPrefixTokens
        ),
        expectedOutputTokens: 1000,
        dispatchWindow: () => {
          const checkedAtMs = now();
          return {
            checkedAtMs,
            deadlineAtMs: turn.deadlineAtMs,
            minimumResponseMs,
            eligibleAtMs: Object.fromEntries(ALLOWED_MODELS.map(({ provider }) =>
              [provider, eligibleDispatchAt(provider, checkedAtMs)]
            )),
          };
        },
      });

      if (!turn.check("routing") || transitioning) return;

      trace.write("decision", {
        callId,
        signals,
        pricing,
        decision,
      });

      if (decision.action === "block") {
        block(ctx, decision.blockCode, decision.reason);
        return;
      }

      mutatingSelection = true;
      try {
        if (decision.action === "switch") {
          const selected = ctx.modelRegistry.find(decision.selectedModel.provider, decision.selectedModel.id);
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
          if (!turn.check("model_selection") || transitioning) return;
          if (!success) {
            block(ctx, "model_change", `Model change failed: ${failure}`);
            return;
          }
          switches++;
        }

        if (decision.plannedEffort !== null) pi.setThinkingLevel(decision.plannedEffort);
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

  pi.on("context_with_system", event => {
    trace.write("context", {
      callId,
      messageCount: event.messages.length,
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
    const fingerprint = contextFingerprint(event.payload);
    const turn = deadline;
    if (mode === "routed" && turn?.active) {
      if (!turn.check("before_dispatch")) return;
      if (ctx.model && !await paceProvider(ctx.model.provider, turn, ctx)) return;
      if (transitioning || ctx.signal?.aborted || !turn.check("before_dispatch")) return;
    }
    providerStartedAt = now();
    if (ctx.model && mode !== "pinned") {
      lastProviderRequest.set(ctx.model.provider, providerStartedAt);
    }
    trace.write("provider_request", {
      callId,
      model: ctx.model ? modelKey(ctx.model) : null,
      effort: ctx.thinkingLevel ?? null,
      dispatchEvidence: "payload_handoff",
      fingerprint,
      mutation: "none",
    });
  });

  pi.on("tool_call", (event, ctx) => {
    if (blocked || transitioning || ctx.signal?.aborted) {
      return { block: true, reason: "Router blocked further tool execution", terminate: true };
    }
    if (mode === "pinned") return;

    const input = event.input as Record<string, unknown>;
    if (typeof input.path === "string") state.recordPath(input.path);
    if (typeof input.command === "string") {
      if (/\b(pytest|vitest|jest|npm test|go test|cargo test)\b/.test(input.command)) {
        testCalls.add(event.toolCallId);
      }
      for (const path of protectedShellPaths(input.command)) state.recordPath(path);
    }

    const current = ALLOWED_MODELS.find(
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
      callId,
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
    const validUsage = usage &&
      [usage.input, usage.output, usage.cacheRead, usage.cacheWrite].every(
        value => Number.isSafeInteger(value) && value >= 0
      ) &&
      Number.isSafeInteger(usage.input + usage.cacheRead + usage.cacheWrite) &&
      [usage.cost?.total, usage.cost?.input, usage.cost?.output, usage.cost?.cacheRead, usage.cost?.cacheWrite]
        .every(value => Number.isFinite(value) && value >= 0) &&
      Number.isFinite(sessionCost + usage.cost.total);
    if (!validUsage) {
      invalidUsage = true;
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
    inputTokens += prefix;
    cachedTokens += usage.cacheRead;

    const key = `${message.provider}/${message.model}`;
    modelMix[key] = (modelMix[key] ?? 0) + 1;

    const frontier = ctx.modelRegistry.find(
      FRONTIER_MODEL.provider,
      FRONTIER_MODEL.id
    );

    if (frontier) {
      pinnedAEstimate += (
        prefix * frontier.cost.input +
        usage.output * frontier.cost.output
      ) / 1_000_000;
    }

    const providerLatencyMs = providerStartedAt === undefined ? null : now() - providerStartedAt;
    trace.write("usage", {
      callId,
      model: key,
      usage,
      mode,
      latencyMs: providerLatencyMs,
      providerLatencyMs,
      turnElapsedMs: mode === "routed" ? deadline?.elapsedMs ?? null : null,
      effort: message.thinkingLevel ?? ctx.thinkingLevel ?? null,
      stopReason: message.stopReason,
    });
  });

  pi.on("agent_settled", () => {
    finishDeadline();
    testCalls.clear();
  });

  pi.on("session_compact", () => {
    state.recordCompaction();

    trace.write("compaction", {
      callId,
      cacheReset: true,
    });
  });

  pi.registerCommand("route-subtask", {
    description: "Start a fresh session from a written subtask specification",

    handler: async (args, ctx) => {
      if (mode !== "routed" || blocked || transitioning) {
        ctx.ui.notify("Routing unavailable", "error");
        return;
      }

      const spec = JSON.parse(
        readFileSync(args.trim(), "utf8")
      ) as SubtaskSpec;

      const prompt = buildSubtaskPrompt(spec);

      await ctx.waitForIdle();

      trace.write("subtask_requested", {
        callId,
        specificationHash: contextFingerprint(spec),
        promptHash: contextFingerprint(prompt),
      });

      const result = await ctx.newSession({
        parentSession: ctx.sessionManager.getSessionFile(),

        withSession: async (freshCtx) => {
          state.recordFreshSubtask();

          for (const path of spec.relevantFiles) {
            state.recordPath(path);
          }

          trace.write("fresh_subtask", {
            callId,
            cacheReset: true,
            mutation: "written_specification",
            specificationHash: contextFingerprint(spec),
          });

          await freshCtx.sendUserMessage(prompt);
        },
      });

      if (result.cancelled) {
        trace.write("subtask_cancelled", { callId });
      }
    },
  });

  pi.registerCommand("route", {
    description: "Inspect or control model routing",
    handler: async (args, ctx) => {
      const command = args.trim();

      if (command === "off" || command === "on") {
        if (mode === "pinned" || transitioning) {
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

      trace.write("route_command", {
        command,
        ...receipt(),
        model: ctx.model ? modelKey(ctx.model) : null,
        effort: ctx.thinkingLevel ?? null,
      });

      ctx.ui.notify(
        JSON.stringify(receipt(), null, 2),
        "info"
      );
    },
  });

  pi.on("session_shutdown", () => {
    finishDeadline();
    trace.write("receipt", receipt());
  });
}
