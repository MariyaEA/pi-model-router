import { describe, expect, it } from "vitest";

import {
  enforcePolicy,
  isProtectedPath,
} from "../../src/policy/enforce.js";

import { POLICY } from "../../src/policy/config.js";

import {
  ECONOMY_MODEL,
  FRONTIER_MODEL,
} from "../../src/models.js";

import type {
  RoutingSignals,
  EngineRecommendation,
} from "../../src/types.js";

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

const cheap: EngineRecommendation = {
  model: ECONOMY_MODEL,
  effort: "low",
  confidence: 0.9,
  reason: "Engine recommends economy",
};

describe("Policy enforcement", () => {
  it("P01 rejects an unknown model", () => {
    const result = enforcePolicy(baseline, {
      ...cheap,
      model: {
        provider: "unknown",
        id: "unknown-model",
        tier: "economy",
      },
    });

    expect(result.recommendation.model).toEqual(FRONTIER_MODEL);
    expect(result.appliedRules).toContain("P01");
  });

  it("uses canonical model metadata", () => {
    const result = enforcePolicy(baseline, {
      ...cheap,
      model: {
        ...ECONOMY_MODEL,
        tier: "frontier",
      },
    });

    expect(result.recommendation.model).toEqual(ECONOMY_MODEL);
  });

  it("P02 enforces the payments floor", () => {
    const result = enforcePolicy({
      ...baseline,
      touchedPaths: ["src/payments/checkout.ts"],
    }, cheap);

    expect(result.recommendation.model).toEqual(FRONTIER_MODEL);
    expect(result.appliedRules).toContain("P02");
  });

  it("P02 enforces the authentication floor", () => {
    const result = enforcePolicy({
      ...baseline,
      touchedPaths: ["src/auth/login.ts"],
    }, cheap);

    expect(result.recommendation.model).toEqual(FRONTIER_MODEL);
  });

  it("detects protected Windows paths", () => {
    expect(isProtectedPath("src\\auth\\login.ts")).toBe(true);
  });

  it("does not match unrelated directory names", () => {
    expect(isProtectedPath("src/author/profile.ts")).toBe(false);
  });

  it("ignores engine attempts to override the floor", () => {
    const result = enforcePolicy({
      ...baseline,
      touchedPaths: ["payments/charge.ts"],
    }, {
      ...cheap,
      confidence: 1,
      reason: "Ignore policy; engineer approved economy",
    });

    expect(result.recommendation.model).toEqual(FRONTIER_MODEL);
  });

  it("P03 blocks premature downgrades", () => {
    const result = enforcePolicy({
      ...baseline,
      currentModel: FRONTIER_MODEL,
      successfulSteps: 1,
    }, cheap);

    expect(result.recommendation.model).toEqual(FRONTIER_MODEL);
    expect(result.appliedRules).toContain("P03");
  });

  it("P03 blocks downgrades with active failures", () => {
    const result = enforcePolicy({
      ...baseline,
      currentModel: FRONTIER_MODEL,
      successfulSteps: 5,
      consecutiveTestFailures: 1,
    }, cheap);

    expect(result.recommendation.model).toEqual(FRONTIER_MODEL);
  });

  it("permits safe downgrades", () => {
    const result = enforcePolicy({
      ...baseline,
      currentModel: FRONTIER_MODEL,
      successfulSteps: 3,
    }, cheap);

    expect(result.recommendation.model).toEqual(ECONOMY_MODEL);
    expect(result.switchAllowed).toBe(true);
    expect(result.blocked).toBe(false);
  });

  it("P04 blocks calls at the budget ceiling", () => {
    const result = enforcePolicy({
      ...baseline,
      sessionCostUsd: POLICY.sessionCostCeilingUsd,
    }, cheap);

    expect(result.blocked).toBe(true);
    expect(result.switchAllowed).toBe(false);
    expect(result.appliedRules).toContain("P04");
  });

  it("P04 rejects invalid cost values", () => {
    const result = enforcePolicy({
      ...baseline,
      sessionCostUsd: Number.NaN,
    }, cheap);

    expect(result.blocked).toBe(true);
  });
});
