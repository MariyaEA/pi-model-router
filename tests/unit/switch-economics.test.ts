// Controlled numerical tests for the switch-cost model. Every figure quoted in DESIGN.md and the
// interview notes is reproduced here. Historical inputs come from committed traces; TTLs used for
// warm-cache cases are explicit test assumptions, not provider facts.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { estimateSwitch, type ModelPricing, type SwitchInput } from "../../src/economics/estimator.ts";
import { forecastError } from "../../src/economics/forecast.ts";
import { fromRegistryCost } from "../../src/economics/provider-pricing.ts";
import { RoutingCoordinator, type RoutingInput } from "../../src/routing/coordinator.ts";
import { RulesEngine } from "../../src/engines/rules-engine.ts";
import { ORIGINAL_POOL, modelKey, type ModelPool } from "../../src/models.ts";
import type { DecisionEngine, RoutingSignals } from "../../src/types.ts";

const root = new URL("../../", import.meta.url).pathname;
const GEMINI = modelKey(ORIGINAL_POOL.frontier);
const GROQ = modelKey(ORIGINAL_POOL.economy);

// Pinned Pi 1.8.0 registry tariffs (USD per million tokens). Both registry cache-write rates are 0.
const REGISTRY = {
  [GEMINI]: { input: 1.5, output: 9, cacheRead: 0.15, cacheWrite: 0 },
  [GROQ]: { input: 0.17, output: 0.36, cacheRead: 0.09, cacheWrite: 0 },
};
// Policy 1.0.0 (frozen traces) substituted the input rate for the write rate and booked a cold
// prefix as a cache write. These are the exact pricing blocks recorded in every frozen decision.
const HISTORICAL: Record<string, ModelPricing> = {
  [GEMINI]: { inputPerMillion: 1.5, outputPerMillion: 9, cachedReadPerMillion: 0.15, cacheWritePerMillion: 1.5, cacheTtlMs: 0 },
  [GROQ]: { inputPerMillion: 0.17, outputPerMillion: 0.36, cachedReadPerMillion: 0.09, cacheWritePerMillion: 0.17, cacheTtlMs: 0 },
};
const usd = (value: number) => Number(value.toFixed(12));

function frozenSignals(prefix = 0, steps = 0): RoutingSignals {
  return {
    currentModel: ORIGINAL_POOL.frontier, touchedPaths: [], consecutiveToolFailures: 0, consecutiveTestFailures: 0,
    successfulSteps: steps, estimatedPrefixTokens: prefix, millisecondsSinceLastCall: null,
    compactionOccurred: false, freshSubtask: false, sessionCostUsd: 0,
  };
}

function routingInput(signals: RoutingSignals, pricing: Record<string, ModelPricing>, newInputTokens: number, output = 1000): RoutingInput {
  return {
    signals, pricing, newInputTokens, expectedOutputTokens: output,
    outputByModel: { [GEMINI]: output, [GROQ]: output },
    dispatchWindow: () => ({ checkedAtMs: 0, deadlineAtMs: 15_000, minimumResponseMs: 5_000, eligibleAtMs: { google: 0, groq: 0 } }),
  };
}

describe("alternative-model estimate on every decision (SE-1)", () => {
  it.each([
    ["the 562-token frozen Best decisions", 562, 0.009843, 0.00045554],
    ["the 1,081-token hermes decision", 1081, 0.0106215, 0.00054377],
  ])("prices the real alternative model for %s", async (_label, newInput, stay, alternative) => {
    for (const pricing of [HISTORICAL, {
      [GEMINI]: fromRegistryCost(REGISTRY[GEMINI]!, 0, true), [GROQ]: fromRegistryCost(REGISTRY[GROQ]!, 0, true),
    }]) {
      const decision = await new RoutingCoordinator(new RulesEngine()).decide(routingInput(frozenSignals(), pricing, newInput));
      expect(decision.action).toBe("stay");
      // The legacy field still compares the candidate (the current model) with itself.
      expect(usd(decision.economics!.switch.totalUsd)).toBe(stay);
      const alt = decision.alternative!;
      expect(alt.model).toBe(GROQ);
      expect(alt.available).toBe(true);
      expect(usd(alt.stayUsd!)).toBe(stay);
      expect(usd(alt.switchUsd!)).toBe(alternative);
      expect(alt.inputs).toMatchObject({ prefixTokens: 0, newInputTokens: newInput, expectedOutputTokens: 1000, alternativeOutputTokens: 1000, stayCacheWarm: false, alternativeCacheWarm: false });
      // Cheaper, but a downgrade from frontier needs 3 successful steps (P03): not permitted.
      expect(alt.savingsUsd!).toBeGreaterThan(0);
      expect(alt.policyEligible).toBe(false);
      expect(alt.policyRules).toEqual(["P03"]);
      expect(alt.switchPermitted).toBe(false);
      expect(alt.note).toMatch(/Economic comparison only/);
    }
  });

  it("never lets a cheaper alternative override the protected-path floor", async () => {
    const cheapEngine: DecisionEngine = { name: "cheap", recommend: async () => ({ model: ORIGINAL_POOL.economy, effort: "low", confidence: 1, reason: "cheaper" }) };
    const signals = { ...frozenSignals(0, 10), touchedPaths: ["src/payments/ledger.ts"] };
    const decision = await new RoutingCoordinator(cheapEngine).decide(routingInput(signals, HISTORICAL, 562));
    expect(decision.action).toBe("stay");
    expect(modelKey(decision.selectedModel)).toBe(GEMINI);
    expect(decision.policy.appliedRules).toContain("P02");
    expect(decision.alternative!.savingsUsd!).toBeGreaterThan(0);
    expect(decision.alternative!.policyEligible).toBe(false);
    expect(decision.alternative!.policyRules).toContain("P02");
    expect(decision.alternative!.switchPermitted).toBe(false);
  });

  it("labels the estimate as unavailable when the pool has no other model", async () => {
    const single: ModelPool = { ...ORIGINAL_POOL, allowed: [ORIGINAL_POOL.frontier] } as ModelPool;
    const decision = await new RoutingCoordinator(new RulesEngine(), single).decide(routingInput(frozenSignals(), HISTORICAL, 562));
    expect(decision.alternative).toMatchObject({ available: false, model: null, switchUsd: null, savingsUsd: null, switchPermitted: null });
    expect(decision.alternative!.unavailableReason).toBe("The pool has no other allowed model");
    expect(usd(decision.alternative!.stayUsd!)).toBe(0.009843);
  });

  it("labels the estimate as unavailable when the alternative has no pricing", async () => {
    const decision = await new RoutingCoordinator(new RulesEngine()).decide(routingInput(frozenSignals(), { [GEMINI]: HISTORICAL[GEMINI]! }, 562));
    expect(decision.alternative).toMatchObject({ available: false, model: GROQ, unavailableReason: "No registry pricing for the alternative model" });
  });

  it("reports dispatch ineligibility separately from policy eligibility", async () => {
    const input = { ...routingInput(frozenSignals(0, 3), HISTORICAL, 562), dispatchWindow: () => ({ checkedAtMs: 0, deadlineAtMs: 15_000, minimumResponseMs: 5_000, eligibleAtMs: { google: 0, groq: 14_000 } }) };
    const decision = await new RoutingCoordinator(new RulesEngine()).decide(input);
    expect(decision.alternative).toMatchObject({ policyEligible: true, dispatchEligible: false, switchPermitted: false });
  });
});

describe("historical tuning switch (evidence/harbor-smoke/successful-switch.jsonl)", () => {
  const events = readFileSync(`${root}evidence/harbor-smoke/successful-switch.jsonl`, "utf8").trim().split("\n").map(line => JSON.parse(line));
  const at = (type: string, callId: number) => events.find(event => event.type === type && event.callId === callId);

  it("reproduces call 4 (the switch) and its forecast error from the trace", () => {
    const decision = at("decision", 4);
    expect(decision.pricing).toEqual(HISTORICAL);
    expect(decision.signals).toMatchObject({ estimatedPrefixTokens: 1737, millisecondsSinceLastCall: 6 });
    expect(decision.decision.economics).toMatchObject({
      cacheWarm: false, stay: { uncachedInputTokens: 31, cachedReadTokens: 0, cacheWriteTokens: 1737, outputTokens: 1000 },
      switch: { uncachedInputTokens: 31, cachedReadTokens: 0, cacheWriteTokens: 1737, outputTokens: 1000 },
    });
    const input: SwitchInput = {
      currentPricing: HISTORICAL[GEMINI]!, candidatePricing: HISTORICAL[GROQ]!, prefixTokens: 1737, newInputTokens: 31,
      expectedOutputTokens: 1000, millisecondsSinceLastCall: 6, compactionOccurred: false, freshSubtask: false,
    };
    const historical = estimateSwitch(input);
    expect(historical.cacheWarm).toBe(false); // TTL assumed 0
    expect(usd(historical.stay.totalUsd)).toBe(0.011652);
    expect(usd(historical.switch.totalUsd)).toBe(0.00066056);
    expect(usd(historical.savingsUsd)).toBe(0.01099144);
    expect(historical.stay).toMatchObject({ cachedReadTokens: 0, cacheWriteTokens: 1737, uncachedInputTokens: 31, outputTokens: 1000 });
    expect(usd(decision.decision.economics.stay.totalUsd)).toBe(0.011652);
    expect(usd(decision.decision.economics.switch.totalUsd)).toBe(0.00066056);
    // Current accounting: implicit caching and the registry's zero write rate book the cold prefix
    // as uncached input instead. Same totals here, because 1.0.0 priced writes at the input rate.
    const current = estimateSwitch({
      ...input, currentPricing: fromRegistryCost(REGISTRY[GEMINI]!, 0, true), candidatePricing: fromRegistryCost(REGISTRY[GROQ]!, 0, true),
    });
    for (const side of [current.stay, current.switch]) {
      expect(side).toMatchObject({ cacheWriteTokens: 0, cachedReadTokens: 0, uncachedInputTokens: 1768, outputTokens: 1000 });
    }
    expect(usd(current.stay.totalUsd)).toBe(0.011652);
    expect(usd(current.switch.totalUsd)).toBe(0.00066056);

    const usage = at("usage", 4);
    expect(usage.model).toBe(GROQ);
    expect(usage.usage).toMatchObject({ input: 1204, cacheRead: 0, cacheWrite: 0, output: 29 });
    expect(usage.usage.cost.totalFromProvider).toBe(false);
    expect(usd(usage.usage.cost.total)).toBe(0.00021512);
    const error = forecastError(historical.switch, HISTORICAL[GROQ]!, usage.usage);
    expect(usd(error.signedUsd)).toBe(-0.00044544);
    expect(usd(error.volumeUsd)).toBe(-0.00044544);
    expect(Math.abs(usd(error.cacheUsd))).toBe(0);
    expect(Math.abs(usd(error.pricingResidualUsd))).toBe(0);
    // Volume split: input (1,204 - 1,768) and output (29 - 1,000) at Groq rates.
    expect(usd((1204 - 1768) * 0.17 / 1e6)).toBe(-0.00009588);
    expect(usd((29 - 1000) * 0.36 / 1e6)).toBe(-0.00034956);
  });

  it("reproduces call 5 (a stay with an observed cache read) and splits its error", () => {
    const usage = at("usage", 5);
    const estimate = estimateSwitch({
      currentPricing: HISTORICAL[GROQ]!, candidatePricing: HISTORICAL[GROQ]!, prefixTokens: 1204, newInputTokens: 37,
      expectedOutputTokens: 1000, millisecondsSinceLastCall: 6, compactionOccurred: false, freshSubtask: false,
    });
    expect(usd(estimate.stay.totalUsd)).toBe(0.00057097);
    expect(usage.usage).toMatchObject({ input: 223, cacheRead: 1024, cacheWrite: 0, output: 28 });
    const error = forecastError(estimate.stay, HISTORICAL[GROQ]!, usage.usage);
    expect(usd(error.signedUsd)).toBe(-0.00043082);
    expect(usd(error.volumeUsd)).toBe(-0.0003489);
    expect(usd(error.cacheUsd)).toBe(-0.00008192); // 1,024 x (0.09 - 0.17) per million: assumed cold, was warm
    expect(Math.abs(usd(error.pricingResidualUsd))).toBe(0);
  });
});

describe("when a switch pays (controlled TTL assumptions, not provider facts)", () => {
  const ttlMs = 300_000; // explicit test assumption
  const gemini = fromRegistryCost(REGISTRY[GEMINI]!, ttlMs, true);
  const groq = fromRegistryCost(REGISTRY[GROQ]!, ttlMs, true);
  const groqWithPremium: ModelPricing = { ...groq, implicitCache: undefined, cacheWritePerMillion: 0.17 * 1.25 };
  const base = (output: number, candidate = groq, since: number | null = 1_000): SwitchInput => ({
    currentPricing: gemini, candidatePricing: candidate, prefixTokens: 60_000, newInputTokens: 0,
    expectedOutputTokens: output, millisecondsSinceLastCall: since, compactionOccurred: false, freshSubtask: false,
  });

  it("finds the 60,000-token warm break-even at 138.89 tokens, so 139 whole tokens", () => {
    expect(1200 / 8.64).toBeCloseTo(138.8889, 4);
    expect(estimateSwitch(base(138)).preferSwitch).toBe(false);
    expect(estimateSwitch(base(139)).preferSwitch).toBe(true);
    expect(estimateSwitch(base(139)).cacheWarm).toBe(true);
    expect(usd(estimateSwitch(base(0)).stay.totalUsd)).toBe(0.009);
    expect(usd(estimateSwitch(base(0)).switch.totalUsd)).toBe(0.0102);
  });

  it("moves the break-even to 434.03 tokens, so 435 whole tokens, under a hypothetical 1.25x write premium", () => {
    expect(3750 / 8.64).toBeCloseTo(434.0278, 4);
    expect(usd(estimateSwitch(base(0, groqWithPremium)).switch.totalUsd)).toBe(0.01275);
    expect(estimateSwitch(base(434, groqWithPremium)).preferSwitch).toBe(false);
    expect(estimateSwitch(base(435, groqWithPremium)).preferSwitch).toBe(true);
  });

  it("changes the recommendation from stay to switch when only cache age changes", () => {
    const warm = estimateSwitch(base(100));
    const cold = estimateSwitch(base(100, groq, ttlMs));
    expect([warm.preferSwitch, cold.preferSwitch]).toEqual([false, true]);
    expect([usd(warm.stay.totalUsd), usd(cold.stay.totalUsd), usd(warm.switch.totalUsd)])
      .toEqual([0.0099, 0.0909, 0.010236]);
    expect(cold.switch).toEqual(warm.switch);
  });

  it("makes every switch pay once the Gemini cache is cold in this fixed example", () => {
    for (const since of [ttlMs, ttlMs + 1, null]) {
      const cold = estimateSwitch(base(0, groq, since));
      expect(cold.cacheWarm).toBe(false);
      expect(usd(cold.stay.totalUsd)).toBe(0.09);
      expect(cold.preferSwitch).toBe(true);
    }
    expect(estimateSwitch({ ...base(0), compactionOccurred: true }).cacheWarm).toBe(false);
    expect(estimateSwitch({ ...base(0), freshSubtask: true }).cacheWarm).toBe(false);
  });

  it("matches the closed form P < 66.5n + 432o for a warm Gemini stay against a cold Groq switch", () => {
    for (const [prefix, newInput, output] of [[60_000, 0, 139], [10_000, 100, 10], [200_000, 31, 450], [1737, 31, 0]] as const) {
      const pays = prefix < 66.5 * newInput + 432 * output;
      const estimate = estimateSwitch({ ...base(output), prefixTokens: prefix, newInputTokens: newInput });
      expect(estimate.preferSwitch).toBe(pays);
    }
  });

  it("books every prefix and new token exactly once", () => {
    const cases: SwitchInput[] = [
      base(10), base(10, groq, null), base(10, groqWithPremium), { ...base(10), compactionOccurred: true },
      { ...base(10), currentPricing: HISTORICAL[GEMINI]!, candidatePricing: HISTORICAL[GROQ]!, newInputTokens: 31 },
    ];
    for (const input of cases) {
      const estimate = estimateSwitch(input);
      for (const side of [estimate.stay, estimate.switch]) {
        expect(side.cachedReadTokens + side.cacheWriteTokens + side.uncachedInputTokens).toBe(input.prefixTokens + input.newInputTokens);
      }
    }
  });

  it("distinguishes a known zero write tariff from a missing one", () => {
    expect(fromRegistryCost({ input: 0.17, output: 0.36, cacheRead: 0.09, cacheWrite: 0 }).cacheWritePerMillion).toBe(0);
    expect(fromRegistryCost({ input: 0.17, output: 0.36, cacheRead: 0.09 }).cacheWritePerMillion).toBe(0.17);
  });
});
