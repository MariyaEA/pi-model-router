export interface ModelPricing {
  inputPerMillion: number;
  cachedReadPerMillion: number;
  cacheWritePerMillion: number;
  outputPerMillion: number;
  cacheTtlMs: number;
}

export interface CallEstimate {
  cachedReadTokens: number;
  cacheWriteTokens: number;
  uncachedInputTokens: number;
  outputTokens: number;
  totalUsd: number;
}

export interface SwitchInput {
  currentPricing: ModelPricing;
  candidatePricing: ModelPricing;
  prefixTokens: number;
  newInputTokens: number;
  expectedOutputTokens: number;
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
  for (const [name, value] of Object.entries(pricing)) {
    validateNonnegative(value, name);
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

  const totalUsd = (
    cachedReadTokens * pricing.cachedReadPerMillion +
    cacheWriteTokens * pricing.cacheWritePerMillion +
    uncachedInputTokens * pricing.inputPerMillion +
    outputTokens * pricing.outputPerMillion
  ) / 1_000_000;

  return {
    ...tokens,
    totalUsd,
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
    millisecondsSinceLastCall !== null &&
    millisecondsSinceLastCall < currentPricing.cacheTtlMs;

  const stay = estimateCall(
    currentPricing,
    cacheWarm ? prefixTokens : 0,
    cacheWarm ? 0 : prefixTokens,
    newInputTokens,
    expectedOutputTokens
  );

  const switched = estimateCall(
    candidatePricing,
    0,
    prefixTokens,
    newInputTokens,
    expectedOutputTokens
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
