import { describe, expect, it } from "vitest";
import { RuntimeState } from
  "../../src/context/runtime-state.js";
import { ECONOMY_MODEL } from
  "../../src/models.js";

describe("RuntimeState", () => {
  it("tracks repeated tool failures", () => {
    const state = new RuntimeState();

    state.recordToolResult(true);
    state.recordToolResult(true);

    expect(
      state.snapshot(ECONOMY_MODEL)
        .consecutiveToolFailures
    ).toBe(2);
  });

  it("tracks test failures separately", () => {
    const state = new RuntimeState();

    state.recordToolResult(true, true);

    const signals = state.snapshot(ECONOMY_MODEL);

    expect(signals.consecutiveTestFailures).toBe(1);
    expect(signals.consecutiveToolFailures).toBe(0);
  });

  it("resets successful progress after failure", () => {
    const state = new RuntimeState();

    state.recordToolResult(false);
    state.recordToolResult(false);
    state.recordToolResult(true);

    expect(
      state.snapshot(ECONOMY_MODEL).successfulSteps
    ).toBe(0);
  });

  it("tracks protected paths without duplicates", () => {
    const state = new RuntimeState();

    state.recordPath("src/auth/login.ts");
    state.recordPath("src/auth/login.ts");

    expect(
      state.snapshot(ECONOMY_MODEL).touchedPaths
    ).toEqual(["src/auth/login.ts"]);
  });

  it("accumulates provider costs", () => {
    const state = new RuntimeState();

    state.recordUsage(1000, 0.01, 1000);
    state.recordUsage(2000, 0.02, 2000);

    const signals = state.snapshot(ECONOMY_MODEL, 3000);

    expect(signals.sessionCostUsd).toBeCloseTo(0.03);
    expect(signals.estimatedPrefixTokens).toBe(2000);
    expect(signals.millisecondsSinceLastCall).toBe(1000);
  });

  it("invalidates cache state after compaction", () => {
    const state = new RuntimeState();

    state.recordUsage(60000, 0.05, 1000);
    state.recordCompaction();

    const signals = state.snapshot(ECONOMY_MODEL);

    expect(signals.estimatedPrefixTokens).toBe(0);
    expect(signals.millisecondsSinceLastCall).toBeNull();
    expect(signals.compactionOccurred).toBe(true);
    expect(signals.sessionCostUsd).toBe(0.05);
  });

  it("preserves security history after compaction", () => {
    const state = new RuntimeState();

    state.recordPath("payments/checkout.ts");
    state.recordCompaction();

    expect(
      state.snapshot(ECONOMY_MODEL).touchedPaths
    ).toContain("payments/checkout.ts");
  });

  it("resets routing history for a fresh subtask", () => {
    const state = new RuntimeState();

    state.recordUsage(1000, 0.05);
    state.recordToolResult(true);
    state.recordFreshSubtask();

    const signals = state.snapshot(ECONOMY_MODEL);

    expect(signals.freshSubtask).toBe(true);
    expect(signals.consecutiveToolFailures).toBe(0);
    expect(signals.millisecondsSinceLastCall).toBeNull();
    expect(signals.sessionCostUsd).toBe(0.05);
  });

  it("rejects invalid provider usage", () => {
    const state = new RuntimeState();

    expect(() => state.recordUsage(1000, NaN)).toThrow();
  });
});
