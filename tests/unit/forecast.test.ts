import { expect, it } from "vitest";
import { forecastError, forecastOutput, logicalPrefix, matchesPrefix } from "../../src/economics/forecast.js";
import { estimateSwitch } from "../../src/economics/estimator.js";
import { fromRegistryCost } from "../../src/economics/provider-pricing.js";

it("prices synthetic warm stay and cold switch without confusing zero and missing tariffs", () => {
  const current = fromRegistryCost({ input: 1.5, output: 9, cacheRead: 0.15, cacheWrite: 0 }, 10, true);
  const candidate = fromRegistryCost({ input: 0.17, output: 0.36, cacheRead: 0.09 }, 0, true);
  expect(current.cacheWritePerMillion).toBe(0);
  expect(candidate.cacheWritePerMillion).toBe(0.17);
  const input = {
    currentPricing: current, candidatePricing: candidate, prefixTokens: 100_000, newInputTokens: 100,
    expectedOutputTokens: 100, millisecondsSinceLastCall: 9, compactionOccurred: false, freshSubtask: false,
  };
  const warm = estimateSwitch(input);
  expect(warm.stay.totalUsd).toBeCloseTo(0.01605, 10);
  expect(warm.switch.totalUsd).toBeCloseTo(0.017053, 10);
  expect(warm.preferSwitch).toBe(false);
  const cold = estimateSwitch({ ...input, millisecondsSinceLastCall: 10 });
  expect(cold.stay.totalUsd).toBeCloseTo(0.15105, 10);
  expect(cold.preferSwitch).toBe(true);
});

it("matches ordered logical prefixes and selects the recent output p75", () => {
  const prior = logicalPrefix("system", "schema", [{ text: "first" }]);
  expect(matchesPrefix(prior, logicalPrefix("system", "schema", [{ text: "first" }, { text: "next" }]))).toBe(true);
  expect(matchesPrefix(prior, logicalPrefix("system", "changed schema", [{ text: "first" }]))).toBe(false);
  expect(forecastOutput([9, 2, 5, 8]).tokens).toBe(8);
  expect(forecastOutput([]).tokens).toBe(1000);
});

it("isolates cache error using the historical Groq call-5 quantities and tariffs", () => {
  const rates = fromRegistryCost({ input: 0.17, output: 0.36, cacheRead: 0.09, cacheWrite: 0 });
  const output = 28;
  const actual = { input: 223, cacheRead: 1024, cacheWrite: 0, output, cost: { total: 0.00014015 } };
  const result = forecastError({
    uncachedInputTokens: 1247, cachedReadTokens: 0, cacheWriteTokens: 0, outputTokens: output,
    totalUsd: 0.00022207,
  }, rates, actual);
  expect(result.cacheUsd).toBeCloseTo(-0.00008192, 12);
  expect(result.volumeUsd).toBeCloseTo(0, 12);
  expect(result.pricingResidualUsd).toBeCloseTo(0, 12);
});
