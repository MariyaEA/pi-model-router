export interface ModelPricing {
  inputPerMillion: number;
  cachedReadPerMillion: number;
  cacheWritePerMillion: number;
  outputPerMillion: number;
  cacheTtlMs: number;
  implicitCache?: boolean;
}

export interface CallEstimate {
  cachedReadTokens: number;
  cacheWriteTokens: number;
  uncachedInputTokens: number;
  outputTokens: number;
  totalUsd: number;
  componentsUsd?: { cachedRead: number; cacheWrite: number; uncachedInput: number; output: number };
}

export interface SwitchInput {
  currentPricing: ModelPricing;
  candidatePricing: ModelPricing;
  prefixTokens: number;
  newInputTokens: number;
  expectedOutputTokens: number;
  candidateOutputTokens?: number;
  millisecondsSinceLastCall: number | null;
  compactionOccurred: boolean;
  freshSubtask: boolean;
}

export interface SwitchEstimate {
  stay: CallEstimate;
  switch: CallEstimate;
  cacheWarm: boolean;
  savingsUsd: number;
  preferSwitch: boolean;
  reason: string;
}

function validateNonnegative(
  value: number,
  name: string
): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid ${name}: ${value}`);
  }
}

export function estimateCall(
  pricing: ModelPricing,
  cachedReadTokens: number,
  cacheWriteTokens: number,
  uncachedInputTokens: number,
  outputTokens: number
): CallEstimate {
  for (const [name, value] of Object.entries(pricing).filter(([key]) => key !== "implicitCache")) {
    validateNonnegative(value as number, name);
  }

  const tokens = {
    cachedReadTokens,
    cacheWriteTokens,
    uncachedInputTokens,
    outputTokens,
  };

  for (const [name, value] of Object.entries(tokens)) {
    validateNonnegative(value, name);
  }

  const componentsUsd = {
    cachedRead: cachedReadTokens * pricing.cachedReadPerMillion / 1_000_000,
    cacheWrite: cacheWriteTokens * pricing.cacheWritePerMillion / 1_000_000,
    uncachedInput: uncachedInputTokens * pricing.inputPerMillion / 1_000_000,
    output: outputTokens * pricing.outputPerMillion / 1_000_000,
  };
  const totalUsd = Object.values(componentsUsd).reduce((sum, value) => sum + value, 0);

  return {
    ...tokens,
    totalUsd,
    componentsUsd,
  };
}

export function estimateSwitch(
  input: SwitchInput
): SwitchEstimate {
  const {
    currentPricing,
    candidatePricing,
    prefixTokens,
    newInputTokens,
    expectedOutputTokens,
    millisecondsSinceLastCall,
    compactionOccurred,
    freshSubtask,
  } = input;

  validateNonnegative(prefixTokens, "prefixTokens");

  if (millisecondsSinceLastCall !== null) {
    validateNonnegative(
      millisecondsSinceLastCall,
      "millisecondsSinceLastCall"
    );
  }

  const cacheWarm =
    !compactionOccurred &&
    !freshSubtask &&
    prefixTokens > 0 &&
    millisecondsSinceLastCall !== null &&
    millisecondsSinceLastCall < currentPricing.cacheTtlMs;

  const stay = estimateCall(
    currentPricing,
    cacheWarm ? prefixTokens : 0,
    cacheWarm || currentPricing.implicitCache ? 0 : prefixTokens,
    newInputTokens + (!cacheWarm && currentPricing.implicitCache ? prefixTokens : 0),
    expectedOutputTokens
  );

  const switched = estimateCall(
    candidatePricing,
    0,
    candidatePricing.implicitCache ? 0 : prefixTokens,
    newInputTokens + (candidatePricing.implicitCache ? prefixTokens : 0),
    input.candidateOutputTokens ?? expectedOutputTokens
  );

  const savingsUsd = stay.totalUsd - switched.totalUsd;
  const preferSwitch = savingsUsd > 0;

  return {
    stay,
    switch: switched,
    cacheWarm,
    savingsUsd,
    preferSwitch,
    reason: preferSwitch
      ? "Candidate has lower estimated next-call cost"
      : cacheWarm
        ? "Retaining warm context is economically preferable"
        : "Candidate does not reduce estimated cost",
  };
}
