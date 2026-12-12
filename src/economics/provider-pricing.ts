import type { ModelPricing } from "./estimator.js";

export interface RegistryCost {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite?: number;
}

export function fromRegistryCost(
  cost: RegistryCost,
  cacheTtlMs = 0,
  implicitCache = false
): ModelPricing {
  const values = [
    cost.input,
    cost.output,
    cost.cacheRead,
    cost.cacheWrite ?? cost.input,
    cacheTtlMs,
  ];

  if (values.some(v => !Number.isFinite(v) || v < 0)) {
    throw new Error("Invalid registry pricing");
  }

  return {
    inputPerMillion: cost.input,
    outputPerMillion: cost.output,
    cachedReadPerMillion: cost.cacheRead,
    cacheWritePerMillion: cost.cacheWrite ?? cost.input,
    cacheTtlMs,
    ...(implicitCache ? { implicitCache } : {}),
  };
}
