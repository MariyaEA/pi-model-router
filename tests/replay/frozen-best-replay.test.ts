// Offline counterfactual replay of the five frozen Best decisions (policy 1.0.0, commit 000e4fe)
// through the current engines, policy and coordinator. This is not a benchmark result: no model
// is called, the task outcomes are the frozen ones, and readiness is an explicit assumption.
// Verify:     npx vitest run tests/replay
// Regenerate: REPLAY_WRITE=1 npx vitest run tests/replay
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { getModel } from "@earendil-works/pi-ai/compat";
import { createEngine } from "../../src/engines/index.ts";
import { RoutingCoordinator } from "../../src/routing/coordinator.ts";
import { estimateSwitch } from "../../src/economics/estimator.ts";
import { fromRegistryCost } from "../../src/economics/provider-pricing.ts";
import { ORIGINAL_POOL, modelKey } from "../../src/models.ts";
import { POLICY } from "../../src/policy/config.ts";
import type { RoutingSignals } from "../../src/types.ts";

const root = new URL("../../", import.meta.url).pathname;
const output = join(root, `evidence/replay/frozen-best-decisions-policy-${POLICY.version}.jsonl`);
const heldout = JSON.parse(readFileSync(join(root, "benchmarks/heldout.json"), "utf8")).tasks as string[];

const ASSUMPTIONS = [
  "Signals are the frozen Best decision signals, unchanged.",
  "Pricing is the pinned Pi 1.8.0 registry through the current fromRegistryCost (implicit caching, no TTL assumption, so cold).",
  "New input tokens are the frozen estimate's uncached input; output is the 1,000-token no-sample forecast used then and now.",
  "Both providers are assumed ready with the full 15,000 ms deadline and 5,000 ms response window; the frozen run recorded no readiness.",
  "Outcomes are the frozen rewards. Nothing was dispatched.",
];

async function replay() {
  const pricing = Object.fromEntries(ORIGINAL_POOL.allowed.map(ref => [
    modelKey(ref), fromRegistryCost(getModel(ref.provider as "google", ref.id as "gemini-3.5-flash").cost, 0, true),
  ]));
  const files = readdirSync(join(root, "traces/decisions")).filter(name => name.endsWith(".jsonl")).sort();
  const rows = [];
  for (const file of files) {
    const record = JSON.parse(readFileSync(join(root, "traces/decisions", file), "utf8").split("\n")[0]!);
    const frozen = record.decision;
    const signals = frozen.signals as RoutingSignals;
    const newInputTokens = frozen.decision.economics.stay.uncachedInputTokens - signals.estimatedPrefixTokens;
    const input = {
      signals, pricing, newInputTokens, expectedOutputTokens: 1000,
      outputByModel: Object.fromEntries(ORIGINAL_POOL.allowed.map(ref => [modelKey(ref), 1000])),
      dispatchWindow: () => ({
        checkedAtMs: 0, deadlineAtMs: POLICY.targetLatencyMs, minimumResponseMs: POLICY.minimumResponseMs,
        eligibleAtMs: Object.fromEntries(ORIGINAL_POOL.allowed.map(ref => [ref.provider, 0])),
      }),
    };
    const byEngine: Record<string, object> = {};
    for (const engine of ["rules", "adaptive"]) {
      const decision = await new RoutingCoordinator(createEngine(engine, ORIGINAL_POOL), ORIGINAL_POOL).decide(input);
      byEngine[engine] = {
        action: decision.action, selectedModel: modelKey(decision.selectedModel),
        proposed: { model: modelKey(decision.proposed.model), effort: decision.proposed.effort, reason: decision.proposed.reason },
        appliedRules: decision.policy.appliedRules, plannedEffort: decision.plannedEffort,
        estimatedCallCostUsd: decision.estimatedCallCostUsd, reason: decision.reason,
        alternative: decision.alternative && {
          model: decision.alternative.model, stayUsd: decision.alternative.stayUsd, switchUsd: decision.alternative.switchUsd,
          savingsUsd: decision.alternative.savingsUsd, policyEligible: decision.alternative.policyEligible,
          policyRules: decision.alternative.policyRules, switchPermitted: decision.alternative.switchPermitted,
          inputs: decision.alternative.inputs,
        },
      };
    }
    // What a switch to the economy model would have been priced at under the current estimator.
    const economy = estimateSwitch({
      currentPricing: pricing[modelKey(signals.currentModel)]!, candidatePricing: pricing[modelKey(ORIGINAL_POOL.economy)]!,
      prefixTokens: signals.estimatedPrefixTokens, newInputTokens, expectedOutputTokens: 1000,
      millisecondsSinceLastCall: signals.millisecondsSinceLastCall,
      compactionOccurred: signals.compactionOccurred, freshSubtask: signals.freshSubtask,
    });
    rows.push({
      label: "counterfactual_replay_not_a_benchmark_result",
      task: record.task,
      source: `traces/decisions/${file}`,
      frozen: {
        policyVersion: "1.0.0", commit: "000e4fe", engine: frozen.decision.engine, action: frozen.decision.action,
        selectedModel: modelKey(frozen.decision.selectedModel), appliedRules: frozen.decision.policy.appliedRules,
        estimatedCallCostUsd: frozen.decision.estimatedCallCostUsd, reason: frozen.decision.reason,
        outcome: record.task_outcome,
        reportedUsage: record.related_events.filter((event: { type: string }) => event.type === "usage")
          .map((event: { usage?: unknown; stopReason?: unknown }) => ({ usage: event.usage, stopReason: event.stopReason })),
      },
      replay: {
        policyVersion: POLICY.version, byEngine,
        stayOnFrontierUsd: economy.stay.totalUsd, switchToEconomyUsd: economy.switch.totalUsd,
        economySwitchSavingsUsd: economy.savingsUsd,
      },
      assumptions: ASSUMPTIONS,
    });
  }
  return rows;
}

it("replays the five frozen Best decisions under the current policy as labelled counterfactuals", async () => {
  const rows = await replay();
  expect(rows.map(row => row.task).sort()).toEqual([...heldout].sort());
  for (const row of rows) {
    expect(row.label).toBe("counterfactual_replay_not_a_benchmark_result");
    expect(Object.keys(row.replay.byEngine).sort()).toEqual(["adaptive", "rules"]);
    expect(row.frozen.action).toBe("stay");
    expect(row.frozen.outcome.reward).toBe(0);
    for (const engine of Object.values(row.replay.byEngine) as Array<{ action: string; appliedRules: string[]; alternative: any }>) {
      // No signal reached a step-up or step-down threshold (0 failures, 0 successful steps), so both engines stay.
      expect(engine.action).toBe("stay");
      expect(engine.appliedRules).toEqual([]);
      // The coordinator itself now records the alternative (Groq) estimate; it matches the independent estimate.
      expect(engine.alternative.model).toBe(modelKey(ORIGINAL_POOL.economy));
      expect(engine.alternative.switchUsd).toBeCloseTo(row.replay.switchToEconomyUsd, 12);
      expect(engine.alternative.policyRules).toEqual(["P03"]);
      expect(engine.alternative.switchPermitted).toBe(false);
    }
    const tokens = row.frozen.estimatedCallCostUsd > 0.01 ? 1081 : 562;
    expect(Number(row.replay.switchToEconomyUsd.toFixed(12))).toBe(tokens === 1081 ? 0.00054377 : 0.00045554);
  }
  const text = rows.map(row => JSON.stringify(row)).join("\n") + "\n";
  if (process.env.REPLAY_WRITE === "1") {
    mkdirSync(join(root, "evidence/replay"), { recursive: true });
    writeFileSync(output, text);
  }
  expect(readFileSync(output, "utf8")).toBe(text);
});
