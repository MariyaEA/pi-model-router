import { describe, expect, it } from "vitest";
import { RulesEngine } from "../../src/engines/rules-engine.js";
import {
  ECONOMY_MODEL,
  FRONTIER_MODEL,
} from "../../src/models.js";
import type { RoutingSignals } from "../../src/types.js";

const engine = new RulesEngine();

const baseline: RoutingSignals = {
  currentModel: ECONOMY_MODEL,
  touchedPaths: [],
  consecutiveToolFailures: 0,
  consecutiveTestFailures: 0,
  successfulSteps: 0,
  estimatedPrefixTokens: 0,
  millisecondsSinceLastCall: null,
  compactionOccurred: false,
  freshSubtask: false,
  sessionCostUsd: 0,
};

describe("RulesEngine", () => {
  it("escalates after repeated tool failures", async () => {
    const result = await engine.recommend({
      ...baseline,
      consecutiveToolFailures: 2,
    });

    expect(result.model).toEqual(FRONTIER_MODEL);
    expect(result.effort).toBe("high");
  });

  it("escalates after repeated test failures", async () => {
    const result = await engine.recommend({
      ...baseline,
      consecutiveTestFailures: 2,
    });

    expect(result.model).toEqual(FRONTIER_MODEL);
  });

  it("recommends downgrade after stable progress", async () => {
    const result = await engine.recommend({
      ...baseline,
      currentModel: FRONTIER_MODEL,
      successfulSteps: 3,
    });

    expect(result.model).toEqual(ECONOMY_MODEL);
  });

  it("retains the current model without evidence", async () => {
    const result = await engine.recommend(baseline);

    expect(result.model).toEqual(ECONOMY_MODEL);
  });

  it("prioritizes failures over successful steps", async () => {
    const result = await engine.recommend({
      ...baseline,
      successfulSteps: 5,
      consecutiveTestFailures: 2,
    });

    expect(result.model).toEqual(FRONTIER_MODEL);
  });
});
