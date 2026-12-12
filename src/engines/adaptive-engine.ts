import type {
  DecisionEngine,
  RoutingSignals,
  EngineRecommendation,
} from "../types.js";

import { ORIGINAL_POOL, type ModelPool } from "../models.js";

export class AdaptiveEngine implements DecisionEngine {
  readonly name = "adaptive";

  constructor(private readonly pool: ModelPool = ORIGINAL_POOL) {}

  async recommend(
    signals: RoutingSignals
  ): Promise<EngineRecommendation> {
    const risk =
      signals.consecutiveToolFailures * 2 +
      signals.consecutiveTestFailures * 3;

    if (risk >= 4) {
      return {
        model: this.pool.frontier,
        effort: "high",
        confidence: 0.85,
        reason: `Elevated runtime risk: ${risk}`,
      };
    }

    if (risk === 0 && signals.successfulSteps >= 3) {
      return {
        model: this.pool.economy,
        effort: "low",
        confidence: 0.8,
        reason: "Stable progress with no active failures",
      };
    }

    return {
      model: signals.currentModel,
      effort: "medium",
      confidence: 0.6,
      reason: `Retain current model; runtime risk: ${risk}`,
    };
  }
}
