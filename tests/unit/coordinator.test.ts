import { describe, expect, it } from "vitest";

import { RoutingCoordinator } from
  "../../src/routing/coordinator.js";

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
});
