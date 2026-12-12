import { contextFingerprint } from "../context/integrity.ts";
import { estimateCall, type CallEstimate, type ModelPricing } from "./estimator.ts";

export const FORECAST_VERSION = "1";

export function cacheAssumptions() {
  function read(name: string, adapterEvidence: string) {
    const raw = process.env[name];
    const ttlMs = raw === undefined ? null : Number(raw);
    if (ttlMs !== null && (!Number.isSafeInteger(ttlMs) || ttlMs <= 0)) {
      throw new Error(`${name} must be a positive integer in milliseconds`);
    }
    return { ttlMs, provenance: raw === undefined ? "unknown" : `operator assumption: ${name}`, adapterEvidence };
  }
  return {
    "google/gemini-3.5-flash": read("ROUTER_GEMINI_CACHE_TTL_MS", "Pi 1.8.0 Google cachedContentTokenCount"),
    "groq/openai/gpt-oss-20b": read("ROUTER_GROQ_CACHE_TTL_MS", "Pi 1.8.0 OpenAI-compatible cached token fields"),
  };
}

export function logicalPrefix(instructions: string, tools: string, messages: readonly unknown[]) {
  return { instructions, tools, messages: messages.map(contextFingerprint) };
}

export function matchesPrefix(before: ReturnType<typeof logicalPrefix>, after: ReturnType<typeof logicalPrefix>) {
  return before.instructions === after.instructions && before.tools === after.tools &&
    before.messages.length <= after.messages.length &&
    before.messages.every((fingerprint, index) => fingerprint === after.messages[index]);
}

export function forecastOutput(observations: readonly number[]) {
  if (!observations.length) return { tokens: 1000, samples: 0, source: "cold-start assumption" };
  const sorted = [...observations].sort((a, b) => a - b);
  return { tokens: sorted[Math.ceil(sorted.length * 0.75) - 1]!, samples: sorted.length, source: "recent successful model outputs, nearest-rank p75" };
}

export function forecastError(
  estimate: CallEstimate, rates: ModelPricing,
  actual: { input: number; cacheRead: number; cacheWrite: number; output: number; cost: { total: number } },
) {
  const coldForecast = estimateCall(rates, 0, 0,
    estimate.uncachedInputTokens + estimate.cachedReadTokens + estimate.cacheWriteTokens, estimate.outputTokens).totalUsd;
  const coldActual = estimateCall(rates, 0, 0, actual.input + actual.cacheRead + actual.cacheWrite, actual.output).totalUsd;
  const repriced = estimateCall(rates, actual.cacheRead, actual.cacheWrite, actual.input, actual.output).totalUsd;
  const signedUsd = actual.cost.total - estimate.totalUsd;
  return {
    signedUsd, absoluteUsd: Math.abs(signedUsd),
    volumeUsd: coldActual - coldForecast,
    cacheUsd: (repriced - coldActual) - (estimate.totalUsd - coldForecast),
    pricingResidualUsd: actual.cost.total - repriced,
  };
}
