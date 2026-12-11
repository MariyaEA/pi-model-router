import type {
  DecisionEngine,
  RoutingSignals,
  EngineRecommendation,
  ModelRef,
  PolicyDecision,
} from "../types.js";

import { modelKey } from "../models.js";
import { enforcePolicy } from "../policy/enforce.js";
import { POLICY } from "../policy/config.js";

import {
  estimateSwitch,
  estimateCall,
} from "../economics/estimator.js";

import type {
  ModelPricing,
  SwitchEstimate,
} from "../economics/estimator.js";

export interface RoutingInput {
  signals: RoutingSignals;
  pricing: Readonly<Record<string, ModelPricing>>;
  newInputTokens: number;
  expectedOutputTokens: number;
}

export interface RoutingDecision {
  engine: string;
  proposed: EngineRecommendation;
  policy: PolicyDecision;
  selectedModel: ModelRef;
  effort: EngineRecommendation["effort"];
  economics: SwitchEstimate | null;
  estimatedCallCostUsd: number;
  action: "stay" | "switch" | "block";
  reason: string;
}

export class RoutingCoordinator {
  constructor(
    private readonly engine: DecisionEngine
  ) {}

  async decide(
    input: RoutingInput
  ): Promise<RoutingDecision> {
    const { signals, pricing } = input;

    const proposed =
      await this.engine.recommend(signals);

    const policy =
      enforcePolicy(signals, proposed);

    const current = signals.currentModel;
    const candidate = policy.recommendation.model;

    const base = {
      engine: this.engine.name,
      proposed,
      policy,
      effort: policy.recommendation.effort,
    };

    if (policy.blocked) {
      return {
        ...base,
        selectedModel: current,
        economics: null,
        estimatedCallCostUsd: 0,
        action: "block",
        reason: policy.reason,
      };
    }

    const currentPricing = pricing[modelKey(current)];
    const candidatePricing = pricing[modelKey(candidate)];

    if (!currentPricing || !candidatePricing) {
      return {
        ...base,
        selectedModel: current,
        economics: null,
        estimatedCallCostUsd: 0,
        action: "block",
        reason: "Missing model pricing",
      };
    }

    const economics = estimateSwitch({
      currentPricing,
      candidatePricing,
      prefixTokens: signals.estimatedPrefixTokens,
      newInputTokens: input.newInputTokens,
      expectedOutputTokens: input.expectedOutputTokens,
      millisecondsSinceLastCall:
        signals.millisecondsSinceLastCall,
      compactionOccurred: signals.compactionOccurred,
      freshSubtask: signals.freshSubtask,
    });

    const modelChanged =
      modelKey(current) !== modelKey(candidate);

    const mandatoryEscalation =
      current.tier === "economy" &&
      candidate.tier === "frontier";

    const shouldSwitch =
      modelChanged &&
      policy.switchAllowed &&
      (
        mandatoryEscalation ||
        economics.preferSwitch
      );

    const selectedModel =
      shouldSwitch ? candidate : current;

    const estimatedCallCostUsd = shouldSwitch
      ? economics.switch.totalUsd
      : economics.stay.totalUsd;

    if (
      signals.sessionCostUsd + estimatedCallCostUsd >
      POLICY.sessionCostCeilingUsd
    ) {
      return {
        ...base,
        selectedModel,
        economics,
        estimatedCallCostUsd,
        action: "block",
        reason: "Estimated call exceeds session budget",
      };
    }

    return {
      ...base,
      selectedModel,
      economics,
      estimatedCallCostUsd,
      action: shouldSwitch ? "switch" : "stay",
      reason: mandatoryEscalation && shouldSwitch
        ? "Escalation takes precedence over savings"
        : modelChanged
          ? economics.reason
          : "Retain current model",
    };
  }
}
