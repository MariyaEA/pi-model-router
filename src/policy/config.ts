export const POLICY = Object.freeze({
  version: "2.4.0",

  protectedDirectories: Object.freeze([
    "payments",
    "auth",
  ]),

  minimumProtectedTier: "frontier" as const,

  sessionCostCeilingUsd: 2,

  targetLatencyMs: 15_000,
  minimumResponseMs: 5_000,

  minimumDowngradeSuccesses: 3,
});
