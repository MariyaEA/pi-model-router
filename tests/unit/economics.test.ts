import { describe, expect, it } from "vitest";

import {
  estimateCall,
  estimateSwitch,
} from "../../src/economics/estimator.js";

import type {
  ModelPricing,
  SwitchInput,
} from "../../src/economics/estimator.js";

const expensive: ModelPricing = {
  inputPerMillion: 5,
  cachedReadPerMillion: 0.25,
  cacheWritePerMillion: 6.25,
  outputPerMillion: 15,
  cacheTtlMs: 300_000,
};

const cheap: ModelPricing = {
  inputPerMillion: 1,
  cachedReadPerMillion: 0.1,
  cacheWritePerMillion: 1.25,
  outputPerMillion: 3,
  cacheTtlMs: 300_000,
};

const baseline: SwitchInput = {
  currentPricing: expensive,
  candidatePricing: cheap,
  prefixTokens: 60_000,
  newInputTokens: 0,
  expectedOutputTokens: 0,
  millisecondsSinceLastCall: 10_000,
  compactionOccurred: false,
  freshSubtask: false,
};

describe("Switch economics", () => {
  it("calculates token costs without double counting", () => {
    const result = estimateCall(
      expensive,
      100_000,
      0,
      10_000,
      1_000
    );

    expect(result.totalUsd).toBeCloseTo(0.09);
  });

  it("retains a cheaper warm cache", () => {
    const result = estimateSwitch(baseline);

    expect(result.cacheWarm).toBe(true);
    expect(result.stay.totalUsd).toBeCloseTo(0.015);
    expect(result.switch.totalUsd).toBeCloseTo(0.075);
    expect(result.preferSwitch).toBe(false);
  });

  it("prefers a cheaper model after cache expiry", () => {
    const result = estimateSwitch({
      ...baseline,
      millisecondsSinceLastCall: 300_001,
    });

    expect(result.cacheWarm).toBe(false);
    expect(result.preferSwitch).toBe(true);
  });

  it("treats the exact TTL boundary as expired", () => {
    const result = estimateSwitch({
      ...baseline,
      millisecondsSinceLastCall: 300_000,
    });

    expect(result.cacheWarm).toBe(false);
  });

  it("invalidates cache assumptions after compaction", () => {
    const result = estimateSwitch({
      ...baseline,
      compactionOccurred: true,
    });

    expect(result.cacheWarm).toBe(false);
    expect(result.preferSwitch).toBe(true);
  });

  it("prefers a cheaper model for a cold subtask", () => {
    const result = estimateSwitch({
      ...baseline,
      freshSubtask: true,
    });

    expect(result.cacheWarm).toBe(false);
    expect(result.preferSwitch).toBe(true);
  });

  it("treats missing call history as cold", () => {
    const result = estimateSwitch({
      ...baseline,
      millisecondsSinceLastCall: null,
    });

    expect(result.cacheWarm).toBe(false);
  });

  it("includes expected output costs", () => {
    const result = estimateSwitch({
      ...baseline,
      expectedOutputTokens: 10_000,
    });

    expect(result.preferSwitch).toBe(true);
  });

  it("rejects invalid token counts", () => {
    expect(() => estimateSwitch({
      ...baseline,
      prefixTokens: -1,
    })).toThrow();
  });

  it("rejects invalid pricing", () => {
    expect(() => estimateSwitch({
      ...baseline,
      candidatePricing: {
        ...cheap,
        inputPerMillion: Number.NaN,
      },
    })).toThrow();
  });
});
