import { expect, it } from "vitest";
import { openRouterRoutingSatisfies, recoveryModelsJson, recoveryRegistryIsSafe, requiredOpenRouterRouting, selectModelPool } from "../../src/models.ts";

const recovery = selectModelPool("recovery");
const required = requiredOpenRouterRouting(recovery, recovery.frontier)!;

it("requires no-fallback zero-price routing only for the OpenRouter recovery model", () => {
  expect(required).toEqual({ allow_fallbacks: false, max_price: { prompt: 0, completion: 0, image: 0, audio: 0, request: 0 } });
  expect(requiredOpenRouterRouting(recovery, recovery.economy)).toBeUndefined();
  expect(requiredOpenRouterRouting(selectModelPool("original"), selectModelPool("original").frontier)).toBeUndefined();
  expect(recoveryModelsJson(recovery)).toEqual({
    providers: { openrouter: { modelOverrides: { [recovery.frontier.id]: { compat: { openRouterRouting: required } } } } },
  });
});

it("accepts extra routing fields but rejects fallbacks, missing or nonzero prices", () => {
  expect(openRouterRoutingSatisfies(required, { ...required, data_collection: "deny" })).toBe(true);
  expect(openRouterRoutingSatisfies(required, { ...required, max_price: { ...required.max_price, prompt: -0 } })).toBe(true);
  expect(openRouterRoutingSatisfies(required, undefined)).toBe(false);
  expect(openRouterRoutingSatisfies(required, { ...required, allow_fallbacks: true })).toBe(false);
  expect(openRouterRoutingSatisfies(required, { ...required, allow_fallbacks: "false" })).toBe(false);
  expect(openRouterRoutingSatisfies(required, { ...required, allow_fallbacks: 0 })).toBe(false);
  expect(openRouterRoutingSatisfies(required, { allow_fallbacks: false })).toBe(false);
  expect(openRouterRoutingSatisfies(required, { ...required, max_price: null })).toBe(false);
  expect(openRouterRoutingSatisfies(required, { ...required, max_price: "0" })).toBe(false);
  expect(openRouterRoutingSatisfies(required, { ...required, max_price: Object.assign([], required.max_price) })).toBe(false);
  expect(openRouterRoutingSatisfies(required, Object.assign([], required))).toBe(false);
  expect(openRouterRoutingSatisfies(required, "routing")).toBe(false);
});

it.each([
  ["nonzero", 0.1], ["null", null], ["empty string", ""], ["undefined", undefined],
  ["boolean false", false], ["boolean true", true], ["string zero", "0"], ["whitespace", " "], ["newline", "\t\n"],
  ["padded zero string", " 0 "], ["hex string", "0x0"], ["exponent string", "0e5"], ["empty array", []],
  ["array of zero", [0]], ["object", {}], ["bigint", 0n], ["NaN", Number.NaN], ["infinity", Number.POSITIVE_INFINITY],
])("rejects a %s price instead of coercing it", (_label, value) => {
  expect(openRouterRoutingSatisfies(required, { ...required, max_price: { ...required.max_price, request: value } })).toBe(false);
});

it("fails closed when the configured requirement itself is malformed or unsafe", () => {
  const actual = { ...required };
  for (const bad of [
    { ...required, allow_fallbacks: true },
    { ...required, max_price: {} },
    { ...required, max_price: { ...required.max_price, prompt: 0.5 } },
    { ...required, max_price: { ...required.max_price, prompt: "0" } },
    { ...required, max_price: { ...required.max_price, prompt: false } },
    { allow_fallbacks: false },
  ]) {
    expect(openRouterRoutingSatisfies(bad as never, { ...actual, max_price: { ...required.max_price, ...(bad as { max_price?: object }).max_price } })).toBe(false);
  }
});

it("treats a recovery registry entry without the routing compat as unsafe", () => {
  const entry = { provider: "openrouter", id: recovery.frontier.id, baseUrl: "https://openrouter.ai/api/v1",
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
  expect(recoveryRegistryIsSafe(recovery, entry)).toBe(false);
  expect(recoveryRegistryIsSafe(recovery, { ...entry, compat: { openRouterRouting: required } })).toBe(true);
  expect(recoveryRegistryIsSafe(selectModelPool("original"), entry)).toBe(true);
});
