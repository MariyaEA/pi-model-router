export type ModelTier = "economy" | "frontier";

export type ThinkingLevel =
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high";

export interface ModelRef {
  provider: string;
  id: string;
  tier: ModelTier;
}

export interface RoutingSignals {
  currentModel: ModelRef;
  touchedPaths: readonly string[];
  consecutiveToolFailures: number;
  consecutiveTestFailures: number;
  successfulSteps: number;
  estimatedPrefixTokens: number;
  millisecondsSinceLastCall: number | null;
  compactionOccurred: boolean;
  freshSubtask: boolean;
  sessionCostUsd: number;
}

export interface EngineRecommendation {
  model: ModelRef;
  effort: ThinkingLevel;
  confidence: number;
  reason: string;
}

export interface DecisionEngine {
  readonly name: string;

  recommend(
    signals: RoutingSignals
  ): Promise<EngineRecommendation>;
}

export interface PolicyDecision {
  recommendation: EngineRecommendation;
  appliedRules: string[];
  switchAllowed: boolean;
  requiresModelChange: boolean;
  blocked: boolean;
  reason: string;
}
