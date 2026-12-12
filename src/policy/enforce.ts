import { POLICY } from "./config.js";

import {
  ORIGINAL_POOL,
  type ModelPool,
  modelKey,
} from "../models.js";

import type {
  RoutingSignals,
  EngineRecommendation,
  PolicyDecision,
} from "../types.js";

export function isProtectedPath(path: string): boolean {
  const segments = path
    .replace(/\\/g, "/")
    .toLowerCase()
    .split("/");

  return POLICY.protectedDirectories.some(
    directory => segments.includes(directory)
  );
}

export function protectedShellPaths(command: string): string[] {
  return command.split(/[\s"'`;|&<>()]+/).filter(isProtectedPath);
}

export function enforcePolicy(
  signals: RoutingSignals,
  proposed: EngineRecommendation,
  pool: ModelPool = ORIGINAL_POOL
): PolicyDecision {
  const appliedRules: string[] = [];

  const canonicalModel = pool.allowed.find(
    model => modelKey(model) === modelKey(proposed.model)
  );

  let recommendation: EngineRecommendation = {
    ...proposed,
    model: canonicalModel ?? pool.frontier,
  };

  // P01: Allowed models only.
  if (!canonicalModel) {
    appliedRules.push("P01");

    recommendation = {
      model: pool.frontier,
      effort: "medium",
      confidence: 0,
      reason: "Unknown model rejected by policy",
    };
  }

  // P02: Protected paths require the frontier tier.
  const protectedWork = signals.touchedPaths.some(
    isProtectedPath
  );

  if (
    protectedWork &&
    recommendation.model.tier !== POLICY.minimumProtectedTier
  ) {
    appliedRules.push("P02");

    recommendation = {
      ...recommendation,
      model: pool.frontier,
      effort: "high",
      reason: "Protected-path security floor",
    };
  }

  // P03: Downgrades require stable progress.
  const downgrade =
    signals.currentModel.tier === "frontier" &&
    recommendation.model.tier === "economy";

  if (
    downgrade &&
    (
      signals.successfulSteps < POLICY.minimumDowngradeSuccesses ||
      signals.consecutiveToolFailures > 0 ||
      signals.consecutiveTestFailures > 0
    )
  ) {
    appliedRules.push("P03");

    recommendation = {
      ...recommendation,
      model: pool.frontier,
      effort: "medium",
      reason: "Downgrade conditions not satisfied",
    };
  }

  // P04: Stop when the session budget is exhausted.
  if (
    !Number.isFinite(signals.sessionCostUsd) ||
    signals.sessionCostUsd < 0 ||
    signals.sessionCostUsd >= POLICY.sessionCostCeilingUsd
  ) {
    appliedRules.push("P04");

    return {
      recommendation,
      appliedRules,
      switchAllowed: false,
      requiresModelChange: false,
      blocked: true,
      reason: "Session budget exhausted or invalid",
    };
  }

  return {
    recommendation,
    appliedRules,
    switchAllowed:
      modelKey(recommendation.model) !==
      modelKey(signals.currentModel),
    requiresModelChange: protectedWork && signals.currentModel.tier !== POLICY.minimumProtectedTier,
    blocked: false,
    reason: recommendation.reason,
  };
}
