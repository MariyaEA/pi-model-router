import { readFileSync } from "node:fs";
import { buildSubtaskPrompt } from
  "../src/context/integrity.ts";
import type { SubtaskSpec } from
  "../src/context/integrity.ts";

import type { ExtensionAPI } from
  "@earendil-works/pi-coding-agent";

import { RuntimeState } from
  "../src/context/runtime-state.ts";

import { contextFingerprint } from
  "../src/context/integrity.ts";

import { RoutingCoordinator } from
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

export default function (pi: ExtensionAPI) {
  let state = new RuntimeState();

  const engineName =
    process.env.ROUTER_ENGINE || "rules";

  const coordinator = new RoutingCoordinator(
    createEngine(engineName)
  );

  const trace = new TraceRecorder(
    process.env.ROUTER_TRACE ||
    "/tmp/router-trace.jsonl"
  );

  let enabled = process.env.ROUTER_ENABLED !== "false";
  let blocked = false;
  let callId = 0;
  let startedAt = 0;
  let switches = 0;
  let sessionCost = 0;
  let pinnedAEstimate = 0;
  let inputTokens = 0;
  let cachedTokens = 0;

  const modelMix: Record<string, number> = {};
  const testCalls = new Set<string>();

  const lastProviderRequest = new Map<string, number>();

  async function paceProvider(provider: string) {
    const intervalMs =
      provider === "google" ? 13000 :
      provider === "groq" ? 65000 : 0;

    const previous = lastProviderRequest.get(provider);

    const waitMs = previous === undefined
      ? 0
      : Math.max(0, previous + intervalMs - Date.now());

    if (waitMs > 0) {
      trace.write("rate_limit_wait", {
        callId,
        provider,
        waitMs,
        reason: "Free-tier request pacing",
      });

      await new Promise<void>(
        resolve => setTimeout(resolve, waitMs)
      );
    }

    lastProviderRequest.set(provider, Date.now());
  }

  function receipt() {
    return {
      engine: engineName,
      enabled,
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

  pi.on("session_start", () => {
    trace.write("session_start", {
      engine: engineName,
      enabled,
    });
  });

  pi.on("turn_start", async (_event, ctx) => {
    callId++;
    startedAt = Date.now();

    if (!ctx.model) return;

    const current = ALLOWED_MODELS.find(
      model =>
        model.provider === ctx.model?.provider &&
        model.id === ctx.model?.id
    );

    if (!current) {
      blocked = true;
      trace.write("routing_error", {
        callId,
        reason: "Current model is not allowlisted",
      });
      ctx.abort();
      return;
    }

    if (!enabled) {
      trace.write("routing_disabled", {
        callId,
        model: modelKey(current),
      });
      return;
    }

    const pricing: Record<string, ModelPricing> = {};

    for (const ref of ALLOWED_MODELS) {
      const model = ctx.modelRegistry.find(
        ref.provider,
        ref.id
      );

      if (model) {
        pricing[modelKey(ref)] =
          fromRegistryCost(model.cost);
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
    });

    trace.write("decision", {
      callId,
      signals,
      pricing,
      decision,
    });

    blocked = decision.action === "block";

    if (blocked) {
      trace.write("budget_or_policy_block", {
        callId,
        reason: decision.reason,
      });
      ctx.abort();
      return;
    }

    if (decision.action === "switch") {
      const selected = ctx.modelRegistry.find(
        decision.selectedModel.provider,
        decision.selectedModel.id
      );

      const success =
        selected ? await pi.setModel(selected) : false;

      trace.write("switch_result", {
        callId,
        requestedModel:
          modelKey(decision.selectedModel),
        success,
      });

      if (!success) {
        blocked = true;
        ctx.abort();
        return;
      }

      switches++;
    }

    if (decision.action === "switch" ||
        modelKey(decision.selectedModel) ===
        modelKey(decision.policy.recommendation.model)) {
      pi.setThinkingLevel(decision.effort);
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
    if (ctx.model) {
      await paceProvider(ctx.model.provider);
    }

    startedAt = Date.now();
    trace.write("provider_request", {
      callId,
      fingerprint: contextFingerprint(event.payload),
      mutation: "none",
      blockedDecision: blocked,
    });

    // Observe only; do not rewrite the payload.
  });

  pi.on("tool_call", (event, ctx) => {
    if (blocked) {
      return {
        block: true,
        reason: "Router policy blocked further tool execution",
        terminate: true,
      };
    }

    const input =
      event.input as Record<string, unknown>;

    if (typeof input.path === "string") {
      state.recordPath(input.path);
    }

    if (typeof input.command === "string") {
      if (/\b(pytest|vitest|jest|npm test|go test|cargo test)\b/
        .test(input.command)) {
        testCalls.add(event.toolCallId);
      }

      if (/(^|[\/\s])(payments|auth)([\/\s]|$)/
        .test(input.command)) {
        state.recordPath(input.command);
      }
    }

    const current = ALLOWED_MODELS.find(
      model =>
        model.provider === ctx.model?.provider &&
        model.id === ctx.model?.id
    );

    const protectedWork = current &&
      state.snapshot(current).touchedPaths.some(
        path => /(^|[\/\\\s])(payments|auth)([\/\\\s]|$)/i
          .test(path)
      );

    if (protectedWork && current?.tier !== "frontier") {
      return {
        block: true,
        reason: "Protected work requires frontier model",
      };
    }
  });

  pi.on("tool_execution_end", event => {
    const isTest = testCalls.delete(event.toolCallId);

    state.recordToolResult(event.isError, isTest);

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

    if (message.stopReason === "error") {
      state.recordToolResult(true);

      trace.write("provider_failure", {
        callId,
        model: `${message.provider}/${message.model}`,
        recoverySignal: "increment_failure_counter",
      });
    }

    const usage = message.usage;

    const prefix =
      usage.input + usage.cacheRead + usage.cacheWrite;

    state.recordUsage(prefix, usage.cost.total);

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

    trace.write("usage", {
      callId,
      model: key,
      usage,
      latencyMs: Date.now() - startedAt,
      stopReason: message.stopReason,
    });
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
      if (!enabled || blocked) {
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

      if (command === "off") {
        enabled = false;
      } else if (command === "on") {
        enabled = true;
      }

      trace.write("route_command", {
        command,
        ...receipt(),
      });

      ctx.ui.notify(
        JSON.stringify(receipt(), null, 2),
        "info"
      );
    },
  });

  pi.on("session_shutdown", () => {
    trace.write("receipt", receipt());
  });
}
