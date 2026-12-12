import type {
  DecisionEngine,
  RoutingSignals,
  EngineRecommendation,
} from "../types.js";

import { ORIGINAL_POOL, type ModelPool } from "../models.js";

export class RulesEngine implements DecisionEngine {
  readonly name = "rules";

  constructor(private readonly pool: ModelPool = ORIGINAL_POOL) {}

  async recommend(
    signals: RoutingSignals
  ): Promise<EngineRecommendation> {
    if (signals.consecutiveToolFailures >= 2) {
      return {
        model: this.pool.frontier,
        effort: "high",
        confidence: 0.9,
        reason: "Repeated tool failures",
      };
    }

    if (signals.consecutiveTestFailures >= 2) {
      return {
        model: this.pool.frontier,
        effort: "high",
        confidence: 0.85,
        reason: "Repeated test failures",
      };
    }

    if (signals.successfulSteps >= 3) {
      return {
        model: this.pool.economy,
        effort: "low",
        confidence: 0.8,
        reason: "Stable progress permits downgrade",
      };
    }

    return {
      model: signals.currentModel,
      effort: "medium",
      confidence: 0.6,
      reason: "Insufficient evidence to change model",
    };
  }
}
