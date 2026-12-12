import { describe, expect, it } from "vitest";

import { RoutingCoordinator } from
  "../../src/routing/coordinator.js";

import { AdaptiveEngine } from "../../src/engines/adaptive-engine.js";

import { RulesEngine } from
  "../../src/engines/rules-engine.js";

import {
  FRONTIER_MODEL,
  ECONOMY_MODEL,
  modelKey,
} from "../../src/models.js";

import type { RoutingInput } from
  "../../src/routing/coordinator.js";

const router = new RoutingCoordinator(
  new RulesEngine()
);

// Synthetic pricing for unit tests only.
const baseline: RoutingInput = {
  signals: {
    currentModel: FRONTIER_MODEL,
    touchedPaths: [],
    consecutiveToolFailures: 0,
    consecutiveTestFailures: 0,
    successfulSteps: 3,
    estimatedPrefixTokens: 60_000,
    millisecondsSinceLastCall: 10_000,
    compactionOccurred: false,
    freshSubtask: false,
    sessionCostUsd: 0,
  },
  pricing: {
    [modelKey(FRONTIER_MODEL)]: {
      inputPerMillion: 5,
      cachedReadPerMillion: 0.25,
      cacheWritePerMillion: 6.25,
      outputPerMillion: 15,
      cacheTtlMs: 300_000,
    },
    [modelKey(ECONOMY_MODEL)]: {
      inputPerMillion: 1,
      cachedReadPerMillion: 0.1,
      cacheWritePerMillion: 1.25,
      outputPerMillion: 3,
      cacheTtlMs: 300_000,
    },
  },
  dispatchWindow: () => ({ checkedAtMs: 0, deadlineAtMs: 15_000, minimumResponseMs: 5000, eligibleAtMs: { google: 0, groq: 0 } }),
  newInputTokens: 0,
  expectedOutputTokens: 0,
};

describe("RoutingCoordinator", () => {
  it("retains the current model when its cache is cheaper",
    async () => {
      const result = await router.decide(baseline);

      expect(result.action).toBe("stay");
      expect(result.selectedModel).toEqual(FRONTIER_MODEL);
      expect(result.economics?.cacheWarm).toBe(true);
    }
  );

  it("switches to economy after cache expiry", async () => {
    const result = await router.decide({
      ...baseline,
      signals: {
        ...baseline.signals,
        millisecondsSinceLastCall: 400_000,
      },
    });

    expect(result.action).toBe("switch");
    expect(result.selectedModel).toEqual(ECONOMY_MODEL);
  });

  it("switches after compaction when economical", async () => {
    const result = await router.decide({
      ...baseline,
      signals: {
        ...baseline.signals,
        compactionOccurred: true,
      },
    });

    expect(result.action).toBe("switch");
  });

  it("enforces the security floor despite higher cost",
    async () => {
      const result = await router.decide({
        ...baseline,
        signals: {
          ...baseline.signals,
          currentModel: ECONOMY_MODEL,
          touchedPaths: ["src/payments/checkout.ts"],
        },
      });

      expect(result.action).toBe("switch");
      expect(result.selectedModel).toEqual(FRONTIER_MODEL);
      expect(result.policy.appliedRules).toContain("P02");
    }
  );

  it("escalates after repeated runtime failures", async () => {
    const result = await router.decide({
      ...baseline,
      signals: {
        ...baseline.signals,
        currentModel: ECONOMY_MODEL,
        consecutiveTestFailures: 2,
      },
    });

    expect(result.action).toBe("switch");
    expect(result.selectedModel).toEqual(FRONTIER_MODEL);
  });

  it("blocks when the budget is exhausted", async () => {
    const result = await router.decide({
      ...baseline,
      signals: {
        ...baseline.signals,
        sessionCostUsd: 2,
      },
    });

    expect(result.action).toBe("block");
  });

  it("blocks a call that would exceed the estimated budget",
    async () => {
      const result = await router.decide({
        ...baseline,
        signals: {
          ...baseline.signals,
          sessionCostUsd: 1.999,
        },
      });

      expect(result.action).toBe("block");
    }
  );

  it("blocks when pricing is unavailable", async () => {
    const result = await router.decide({
      ...baseline,
      pricing: {},
    });

    expect(result.action).toBe("block");
  });

  it("blocks a readiness fallback when staying would exceed the estimated budget", async () => {
    const result = await router.decide({
      ...baseline,
      signals: { ...baseline.signals, compactionOccurred: true, sessionCostUsd: 1.8 },
      dispatchWindow: () => ({
        checkedAtMs: 0, deadlineAtMs: 15_000, minimumResponseMs: 5000, eligibleAtMs: { google: 0, groq: 65_000 },
      }),
    });
    expect(result).toMatchObject({
      action: "block", blockCode: "projected_budget", selectedModel: FRONTIER_MODEL,
    });
  });

  it("allows a policy and budget compliant uneconomical switch when current lacks headroom", async () => {
    const result = await router.decide({
      ...baseline,
      dispatchWindow: () => ({
        checkedAtMs: 0, deadlineAtMs: 15_000, minimumResponseMs: 5000, eligibleAtMs: { google: 15_000, groq: 0 },
      }),
    });
    expect(result).toMatchObject({
      action: "switch", selectedModel: ECONOMY_MODEL,
      economics: { preferSwitch: false },
      initialPolicy: { recommendation: { model: ECONOMY_MODEL, effort: "low" } },
      policy: { recommendation: { model: ECONOMY_MODEL, effort: "medium" } },
      plannedEffort: "medium",
    });
  });


  it.each([
    { eligibleAtMs: 10_000, action: "stay" },
    { eligibleAtMs: 10_001, action: "block" },
  ])("requires the full response window at the dispatch boundary ($eligibleAtMs ms)", async ({ eligibleAtMs, action }) => {
    const result = await router.decide({
      ...baseline,
      signals: { ...baseline.signals, successfulSteps: 0 },
      dispatchWindow: () => ({
        checkedAtMs: 0, deadlineAtMs: 15_000, minimumResponseMs: 5000,
        eligibleAtMs: { google: eligibleAtMs, groq: 0 },
      }),
    });
    expect(result.action).toBe(action);
    if (result.action === "block") expect(result.blockCode).toBe("provider_not_ready");
  });

  it("blocks an exhausted budget before considering a ready latency fallback", async () => {
    const result = await router.decide({
      ...baseline,
      signals: { ...baseline.signals, currentModel: ECONOMY_MODEL, sessionCostUsd: 2 },
      dispatchWindow: () => { throw new Error("Budget must be checked before readiness"); },
    });
    expect(result).toMatchObject({ action: "block", blockCode: "session_budget" });
  });

  it("blocks a ready headroom fallback when it would exceed the projected budget", async () => {
    const result = await router.decide({
      ...baseline,
      signals: { ...baseline.signals, currentModel: ECONOMY_MODEL, sessionCostUsd: 1.9 },
      dispatchWindow: () => ({
        checkedAtMs: 0, deadlineAtMs: 15_000, minimumResponseMs: 5000,
        eligibleAtMs: { google: 0, groq: 65_000 },
      }),
    });
    expect(result).toMatchObject({
      action: "block", blockCode: "projected_budget", selectedModel: FRONTIER_MODEL,
    });
  });


  describe.each([new RulesEngine(), new AdaptiveEngine()])("$name latency fallback policy", engine => {
    const coordinator = new RoutingCoordinator(engine);
    const dispatchWindow: RoutingInput["dispatchWindow"] = () => ({
      checkedAtMs: 0, deadlineAtMs: 15_000, minimumResponseMs: 5000,
      eligibleAtMs: { google: 10_001, groq: 0 },
    });

    it("blocks economy fallback for a protected frontier session under P02", async () => {
      const result = await coordinator.decide({
        ...baseline,
        signals: { ...baseline.signals, touchedPaths: ["src/payments/ledger.ts"] },
        dispatchWindow,
      });
      expect(result).toMatchObject({
        action: "block", blockCode: "provider_not_ready", selectedModel: FRONTIER_MODEL,
        proposed: { model: ECONOMY_MODEL },
        policy: { recommendation: { model: FRONTIER_MODEL }, appliedRules: ["P02"] },
      });
    });

    it("blocks economy fallback before the P03 stable-progress threshold", async () => {
      const result = await coordinator.decide({
        ...baseline,
        signals: { ...baseline.signals, successfulSteps: 2 },
        dispatchWindow,
      });
      expect(result).toMatchObject({
        action: "block", blockCode: "provider_not_ready", selectedModel: FRONTIER_MODEL,
        proposed: { model: FRONTIER_MODEL },
      });
    });
  });

});
