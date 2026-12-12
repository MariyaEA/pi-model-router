// Offline replay of the historical TUNING trace (evidence/harbor-smoke/successful-switch.jsonl,
// policy 1.0.0, not a held-out run) through the CURRENT forecaster and estimator. No model is
// called. It answers one question: how far would today's estimates have been from the usage the
// provider actually reported on those six calls?
// Verify:     npx vitest run tests/replay
// Regenerate: REPLAY_WRITE=1 npx vitest run tests/replay
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { getModel } from "@earendil-works/pi-ai/compat";
import { estimateSwitch } from "../../src/economics/estimator.ts";
import { forecastError, forecastOutput } from "../../src/economics/forecast.ts";
import { fromRegistryCost } from "../../src/economics/provider-pricing.ts";
import { ORIGINAL_POOL, modelKey } from "../../src/models.ts";
import { POLICY } from "../../src/policy/config.ts";

const root = new URL("../../", import.meta.url).pathname;
const source = "evidence/harbor-smoke/successful-switch.jsonl";
const output = join(root, `evidence/replay/tuning-switch-forecast-policy-${POLICY.version}.jsonl`);
const usd = (value: number) => Number(value.toFixed(12)) + 0; // + 0 turns -0 into 0

const ASSUMPTIONS = [
  "Inputs are the recorded prefix, new-token count, model choice and time since last call of each tuning decision.",
  "Output forecasts come from forecastOutput over the reported outputs of earlier successful calls on the same model (nearest-rank p75; 1,000 with no samples), as the router computes them.",
  "Pricing is the pinned Pi 1.8.0 registry through the current fromRegistryCost: zero write rate, implicit caching, no TTL assumption, so every prefix is priced cold.",
  "Errors compare the estimate for the model that actually ran with the usage that provider reported, priced by forecastError.",
];

function replay() {
  const events = readFileSync(join(root, source), "utf8").trim().split("\n").map(line => JSON.parse(line));
  const pricing = Object.fromEntries(ORIGINAL_POOL.allowed.map(ref => [
    modelKey(ref), fromRegistryCost(getModel(ref.provider as "google", ref.id as "gemini-3.5-flash").cost, 0, true),
  ]));
  const outputs = new Map<string, number[]>();
  const rows = [];
  for (const decision of events.filter(event => event.type === "decision")) {
    const callId = decision.callId as number;
    const usage = events.find(event => event.type === "usage" && event.callId === callId);
    const current = modelKey(decision.signals.currentModel);
    const selected = modelKey(decision.decision.selectedModel);
    const stayTokens = decision.decision.economics.stay;
    const prefixTokens = decision.signals.estimatedPrefixTokens as number;
    const newInputTokens = stayTokens.cacheWriteTokens + stayTokens.uncachedInputTokens + stayTokens.cachedReadTokens - prefixTokens;
    const currentForecast = forecastOutput(outputs.get(current) ?? []);
    const selectedForecast = forecastOutput(outputs.get(selected) ?? []);
    const estimate = estimateSwitch({
      currentPricing: pricing[current]!, candidatePricing: pricing[selected]!, prefixTokens, newInputTokens,
      expectedOutputTokens: currentForecast.tokens, candidateOutputTokens: selectedForecast.tokens,
      millisecondsSinceLastCall: decision.signals.millisecondsSinceLastCall,
      compactionOccurred: false, freshSubtask: false,
    });
    const ran = selected === current ? estimate.stay : estimate.switch;
    const error = forecastError(ran, pricing[selected]!, usage.usage);
    rows.push({
      kind: "offline_tuning_replay", callId, currentModel: current, modelThatRan: selected,
      action: selected === current ? "stay" : "switch",
      inputs: { prefixTokens, newInputTokens, millisecondsSinceLastCall: decision.signals.millisecondsSinceLastCall },
      outputForecast: { current: currentForecast, ran: selectedForecast },
      estimateUsd: { stay: usd(estimate.stay.totalUsd), switch: usd(estimate.switch.totalUsd), ran: usd(ran.totalUsd) },
      historicalEstimateUsd: usd(selected === current ? decision.decision.economics.stay.totalUsd : decision.decision.economics.switch.totalUsd),
      reported: { input: usage.usage.input, cacheRead: usage.usage.cacheRead, cacheWrite: usage.usage.cacheWrite, output: usage.usage.output, costUsd: usd(usage.usage.cost.total) },
      errorUsd: { signed: usd(error.signedUsd), volume: usd(error.volumeUsd), cache: usd(error.cacheUsd), pricingResidual: usd(error.pricingResidualUsd) },
      relativeError: Number((error.signedUsd / ran.totalUsd).toFixed(4)),
    });
    if (usage.usage.output !== undefined) outputs.set(selected, [...(outputs.get(selected) ?? []), usage.usage.output].slice(-8));
  }
  return rows;
}

it("replays the tuning calls through the current forecaster and estimator (offline, labelled)", () => {
  const rows = replay();
  expect(rows).toHaveLength(6);
  const call = (id: number) => rows.find(row => row.callId === id)!;

  // Call 4, the switch: Groq had no output history, so it still gets the 1,000-token default.
  expect(call(4)).toMatchObject({ action: "switch", modelThatRan: "groq/openai/gpt-oss-20b" });
  expect(call(4).outputForecast.ran).toMatchObject({ tokens: 1000, samples: 0 });
  expect(call(4).estimateUsd.ran).toBe(0.00066056);
  expect(call(4).errorUsd).toMatchObject({ signed: -0.00044544, volume: -0.00044544, pricingResidual: 0 });

  // Call 5, a stay: the forecast is Groq's one observed output (29), so only the cache is wrong.
  expect(call(5).outputForecast.ran).toMatchObject({ tokens: 29, samples: 1 });
  expect(call(5).estimateUsd.ran).toBe(0.00022141);
  expect(call(5).historicalEstimateUsd).toBe(0.00057097);
  expect(call(5).errorUsd).toMatchObject({ signed: -0.00008126, volume: 0.00000066, cache: -0.00008192, pricingResidual: 0 });

  // Call 6, a cold stay: estimate within 0.2% of reported usage.
  expect(call(6).outputForecast.ran).toMatchObject({ tokens: 29, samples: 2 });
  expect(call(6).estimateUsd.ran).toBe(0.00022753);
  expect(call(6).reported.costUsd).toBe(0.00022709);
  expect(call(6).errorUsd.signed).toBe(-0.00000044);

  // Gemini calls 2-3: the p75 includes the 329-token first answer, so output is over-forecast.
  expect(call(2).outputForecast.ran.tokens).toBe(329);
  expect(call(3).outputForecast.ran.tokens).toBe(329);
  for (const row of rows) expect(Math.abs(row.errorUsd.pricingResidual)).toBe(0);

  const header = {
    kind: "offline_tuning_replay_header",
    label: "OFFLINE REPLAY OF TUNING EVIDENCE: not a held-out result, no model was called",
    source, sourcePolicyVersion: "1.0.0", replayPolicyVersion: POLICY.version, assumptions: ASSUMPTIONS,
  };
  const text = [header, ...rows].map(row => JSON.stringify(row)).join("\n") + "\n";
  if (process.env.REPLAY_WRITE === "1") writeFileSync(output, text);
  expect(readFileSync(output, "utf8")).toBe(text);
});
