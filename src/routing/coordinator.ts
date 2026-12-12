import type {
  DecisionEngine,
  RoutingSignals,
  EngineRecommendation,
  ModelRef,
  PolicyDecision,
} from "../types.js";

import { ORIGINAL_POOL, modelKey, type ModelPool } from "../models.js";
import { enforcePolicy } from "../policy/enforce.js";
import { POLICY } from "../policy/config.js";

import {
  estimateSwitch,
} from "../economics/estimator.js";

import type {
  CallEstimate,
  ModelPricing,
  SwitchEstimate,
} from "../economics/estimator.js";

/**
 * Stay-versus-alternative pricing for the model the session is NOT on. It is recorded on every
 * decision so that a stay can be checked against the cost of actually switching. It is an
 * economic comparison only: eligibility is reported, but selection is decided by policy and the
 * coordinator, never by this estimate.
 */
export interface AlternativeEstimate {
  kind: "alternative_model_estimate";
  note: "Economic comparison only; policy decides whether a switch is permitted";
  currentModel: string;
  model: string | null;
  available: boolean;
  unavailableReason: string | null;
  policyEligible: boolean | null;
  policyRules: string[];
  dispatchEligible: boolean | null;
  switchPermitted: boolean | null;
  inputs: {
    prefixTokens: number;
    newInputTokens: number;
    expectedOutputTokens: number;
    alternativeOutputTokens: number;
    millisecondsSinceLastCall: number | null;
    currentCacheTtlMs: number;
    stayCacheWarm: boolean;
    alternativeCacheWarm: false;
    compactionOccurred: boolean;
    freshSubtask: boolean;
  };
  pricing: { current: ModelPricing; alternative: ModelPricing | null };
  stay: CallEstimate | null;
  switch: CallEstimate | null;
  stayUsd: number | null;
  switchUsd: number | null;
  savingsUsd: number | null;
}

export interface DispatchWindow {
  checkedAtMs: number;
  deadlineAtMs: number;
  minimumResponseMs: number;
  eligibleAtMs: Readonly<Record<string, number>>;
}

export interface RoutingInput {
  signals: RoutingSignals;
  pricing: Readonly<Record<string, ModelPricing>>;
  newInputTokens: number;
  expectedOutputTokens: number;
  outputByModel?: Readonly<Record<string, number>>;
  dispatchWindow(): DispatchWindow;
}

interface RoutingDecisionDetails {
  engine: string;
  proposed: EngineRecommendation;
  policy: PolicyDecision;
  initialPolicy?: PolicyDecision;
  selectedModel: ModelRef;
  plannedEffort: EngineRecommendation["effort"] | null;
  economics: SwitchEstimate | null;
  alternative: AlternativeEstimate | null;
  estimatedCallCostUsd: number;
  dispatch?: DispatchWindow;
  reason: string;
}

export type RoutingDecision = RoutingDecisionDetails & (
  | { action: "stay" | "switch" }
  | { action: "block"; blockCode: "session_budget" | "missing_pricing" | "projected_budget" | "provider_not_ready" }
);

export class RoutingCoordinator {
  constructor(
    private readonly engine: DecisionEngine,
    readonly pool: ModelPool = ORIGINAL_POOL
  ) {}

  private alternativeEstimate(
    input: RoutingInput,
    proposed: EngineRecommendation,
    currentPricing: ModelPricing,
    estimate: (pricing: ModelPricing, model: ModelRef) => SwitchEstimate,
    canDispatch: (model: ModelRef) => boolean,
  ): AlternativeEstimate {
    return alternativeFor(this, input, proposed, currentPricing, estimate, canDispatch);
  }

  async decide(
    input: RoutingInput
  ): Promise<RoutingDecision> {
    const { signals, pricing } = input;
    const proposed = await this.engine.recommend(signals);
    const policy = enforcePolicy(signals, proposed, this.pool);
    const current = signals.currentModel;
    const candidate = policy.recommendation.model;
    const base = { engine: this.engine.name, proposed, policy };
    const blocked = {
      ...base, selectedModel: current, plannedEffort: null,
      economics: null, alternative: null, estimatedCallCostUsd: 0, action: "block" as const,
    };
    if (policy.blocked) {
      return { ...blocked, blockCode: "session_budget", reason: policy.reason };
    }

    const currentPricing = pricing[modelKey(current)];
    const candidatePricing = pricing[modelKey(candidate)];
    if (!currentPricing || !candidatePricing) {
      return { ...blocked, blockCode: "missing_pricing", reason: "Missing model pricing" };
    }

    const estimate = (otherPricing: ModelPricing, model: ModelRef) => estimateSwitch({
      currentPricing,
      candidatePricing: otherPricing,
      prefixTokens: signals.estimatedPrefixTokens,
      newInputTokens: input.newInputTokens,
      expectedOutputTokens: input.expectedOutputTokens,
      candidateOutputTokens: input.outputByModel?.[modelKey(model)],
      millisecondsSinceLastCall: signals.millisecondsSinceLastCall,
      compactionOccurred: signals.compactionOccurred,
      freshSubtask: signals.freshSubtask,
    });

    let economics = estimate(candidatePricing, candidate);
    const dispatch = input.dispatchWindow();
    const canDispatch = (model: ModelRef) => {
      const eligibleAt = dispatch.eligibleAtMs[model.provider];
      return eligibleAt !== undefined && hasResponseHeadroom(
        Math.max(dispatch.checkedAtMs, eligibleAt), dispatch.deadlineAtMs, dispatch.minimumResponseMs
      );
    };
    const requiredSwitch = policy.requiresModelChange ||
      (current.tier === "economy" && candidate.tier === "frontier");
    const preferredSwitch = policy.switchAllowed && (requiredSwitch || economics.preferSwitch);
    let selectedPolicy = policy;
    let selectedModel = preferredSwitch && (requiredSwitch || canDispatch(candidate)) ? candidate : current;
    let reason = requiredSwitch
      ? "Escalation takes precedence over savings"
      : preferredSwitch && selectedModel === current
        ? "Retain current model because the optional switch lacks response headroom"
        : policy.switchAllowed ? economics.reason : "Retain current model";

    if (!requiredSwitch && selectedModel === current && !canDispatch(current)) {
      const alternate = this.pool.allowed.find(model => modelKey(model) !== modelKey(current));
      const alternatePricing = alternate && pricing[modelKey(alternate)];
      if (alternate && alternatePricing && canDispatch(alternate)) {
        const alternatePolicy = enforcePolicy(signals, {
          ...proposed, model: alternate, effort: "medium",
          reason: "Current provider lacks response headroom",
        }, this.pool);
        if (!alternatePolicy.blocked && modelKey(alternatePolicy.recommendation.model) === modelKey(alternate)) {
          selectedModel = alternate;
          selectedPolicy = alternatePolicy;
          economics = estimate(alternatePricing, alternate);
          reason = "Switch to a policy-compliant provider with response headroom";
        }
      }
    }

    const switching = modelKey(selectedModel) !== modelKey(current);
    const estimatedCallCostUsd = switching ? economics.switch.totalUsd : economics.stay.totalUsd;
    const alternative = this.alternativeEstimate(input, proposed, currentPricing, estimate, canDispatch);
    const planned = {
      ...base,
      ...(selectedPolicy !== policy ? { initialPolicy: policy } : {}),
      policy: selectedPolicy,
      selectedModel, economics, alternative, estimatedCallCostUsd, dispatch,
    };

    if (signals.sessionCostUsd + estimatedCallCostUsd > POLICY.sessionCostCeilingUsd) {
      return {
        ...planned, plannedEffort: null, action: "block", blockCode: "projected_budget",
        reason: "Estimated call exceeds session budget",
      };
    }
    if (!canDispatch(selectedModel)) {
      return {
        ...planned, plannedEffort: null, action: "block", blockCode: "provider_not_ready",
        reason: requiredSwitch
          ? "Required frontier provider lacks response headroom"
          : "No eligible routing choice has response headroom",
      };
    }

    return {
      ...planned, plannedEffort: modelKey(selectedModel) === modelKey(selectedPolicy.recommendation.model)
        ? selectedPolicy.recommendation.effort : null,
      action: switching ? "switch" : "stay", reason,
    };
  }
}

function alternativeFor(
  coordinator: { pool: ModelPool },
  input: RoutingInput,
  proposed: EngineRecommendation,
  currentPricing: ModelPricing,
  estimate: (pricing: ModelPricing, model: ModelRef) => SwitchEstimate,
  canDispatch: (model: ModelRef) => boolean,
): AlternativeEstimate {
  const { signals, pricing } = input;
  const current = signals.currentModel;
  const model = coordinator.pool.allowed.find(item => modelKey(item) !== modelKey(current));
  const alternativePricing = model ? pricing[modelKey(model)] : undefined;
  const stayOnly = estimateSwitch({
    currentPricing, candidatePricing: currentPricing,
    prefixTokens: signals.estimatedPrefixTokens, newInputTokens: input.newInputTokens,
    expectedOutputTokens: input.expectedOutputTokens,
    millisecondsSinceLastCall: signals.millisecondsSinceLastCall,
    compactionOccurred: signals.compactionOccurred, freshSubtask: signals.freshSubtask,
  });
  const inputs = {
    prefixTokens: signals.estimatedPrefixTokens,
    newInputTokens: input.newInputTokens,
    expectedOutputTokens: input.expectedOutputTokens,
    alternativeOutputTokens: (model && input.outputByModel?.[modelKey(model)]) ?? input.expectedOutputTokens,
    millisecondsSinceLastCall: signals.millisecondsSinceLastCall,
    currentCacheTtlMs: currentPricing.cacheTtlMs,
    stayCacheWarm: stayOnly.cacheWarm,
    alternativeCacheWarm: false as const,
    compactionOccurred: signals.compactionOccurred,
    freshSubtask: signals.freshSubtask,
  };
  const common = {
    kind: "alternative_model_estimate" as const,
    note: "Economic comparison only; policy decides whether a switch is permitted" as const,
    currentModel: modelKey(current),
  };
  if (!model || !alternativePricing) {
    return {
      ...common, model: model ? modelKey(model) : null, available: false,
      unavailableReason: model ? "No registry pricing for the alternative model" : "The pool has no other allowed model",
      policyEligible: null, policyRules: [], dispatchEligible: null, switchPermitted: null, inputs,
      pricing: { current: currentPricing, alternative: null },
      stay: stayOnly.stay, switch: null, stayUsd: stayOnly.stay.totalUsd, switchUsd: null, savingsUsd: null,
    };
  }
  const priced = estimate(alternativePricing, model);
  const alternativePolicy = enforcePolicy(signals, {
    ...proposed, model, reason: "Economic comparison against the alternative model",
  }, coordinator.pool);
  const policyEligible = !alternativePolicy.blocked && alternativePolicy.switchAllowed &&
    modelKey(alternativePolicy.recommendation.model) === modelKey(model);
  const dispatchEligible = canDispatch(model);
  return {
    ...common, model: modelKey(model), available: true, unavailableReason: null,
    policyEligible, policyRules: alternativePolicy.appliedRules, dispatchEligible,
    switchPermitted: policyEligible && dispatchEligible, inputs,
    pricing: { current: currentPricing, alternative: alternativePricing },
    stay: priced.stay, switch: priced.switch,
    stayUsd: priced.stay.totalUsd, switchUsd: priced.switch.totalUsd, savingsUsd: priced.savingsUsd,
  };
}

export function hasResponseHeadroom(dispatchAtMs: number, deadlineAtMs: number, minimumResponseMs: number): boolean {
  return dispatchAtMs < deadlineAtMs && deadlineAtMs - dispatchAtMs >= minimumResponseMs;
}
