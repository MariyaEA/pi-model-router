import { ALLOWED_MODELS, modelKey } from "../models.js";

export const POLICY = Object.freeze({
  version: "1.0.0",

  allowedModels: Object.freeze(
    ALLOWED_MODELS.map(modelKey)
  ),

  protectedDirectories: Object.freeze([
    "payments",
    "auth",
  ]),

  minimumProtectedTier: "frontier" as const,

  sessionCostCeilingUsd: 2,

  targetLatencyMs: 15000,

  minimumDowngradeSuccesses: 3,
});
