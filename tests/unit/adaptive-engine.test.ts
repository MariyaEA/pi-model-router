import { describe, expect, it } from "vitest";
import { createEngine } from "../../src/engines/index.js";
import {
  ECONOMY_MODEL,
  FRONTIER_MODEL,
} from "../../src/models.js";
import type { RoutingSignals } from "../../src/types.js";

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

describe("AdaptiveEngine", () => {
  const engine = createEngine("adaptive");

  it("escalates after repeated tool failures", async () => {
    const result = await engine.recommend({
      ...baseline,
      consecutiveToolFailures: 2,
    });

    expect(result.model).toEqual(FRONTIER_MODEL);
  });

  it("escalates on combined failure signals", async () => {
    const result = await engine.recommend({
      ...baseline,
      consecutiveToolFailures: 1,
      consecutiveTestFailures: 1,
    });

    expect(result.model).toEqual(FRONTIER_MODEL);
  });

  it("downgrades after stable progress", async () => {
    const result = await engine.recommend({
      ...baseline,
      currentModel: FRONTIER_MODEL,
      successfulSteps: 3,
    });

    expect(result.model).toEqual(ECONOMY_MODEL);
  });

  it("does not downgrade with active failures", async () => {
    const result = await engine.recommend({
      ...baseline,
      currentModel: FRONTIER_MODEL,
      consecutiveToolFailures: 1,
      successfulSteps: 5,
    });

    expect(result.model).toEqual(FRONTIER_MODEL);
  });

  it("supports interchangeable engines", () => {
    expect(createEngine("rules").name).toBe("rules");
    expect(createEngine("adaptive").name).toBe("adaptive");
  });

  it("rejects unknown engines", () => {
    expect(() => createEngine("invalid")).toThrow();
  });
});
