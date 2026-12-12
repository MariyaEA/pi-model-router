import pools from "./model-pools.json" with { type: "json" };
import type { ModelRef } from "./types.js";

type ModelPoolName = keyof typeof pools;

function definePool(name: ModelPoolName) {
  const { frontier, economy } = pools[name];
  const reference = ({ provider, id }: { provider: string; id: string }, tier: ModelRef["tier"]) =>
    Object.freeze({ provider, id, tier });
  const frontierModel = reference(frontier, "frontier");
  const economyModel = reference(economy, "economy");
  return Object.freeze({
    name, frontier: frontierModel, economy: economyModel,
    allowed: Object.freeze([frontierModel, economyModel]),
    providers: Object.freeze([frontier, economy]),
  });
}

export type ModelPool = ReturnType<typeof definePool>;
export const ORIGINAL_POOL = definePool("original");

export function selectModelPool(name = process.env.ROUTER_MODEL_POOL ?? "original"): ModelPool {
  if (name === "original") return ORIGINAL_POOL;
  if (name === "recovery") return definePool(name);
  throw new Error(`Unknown ROUTER_MODEL_POOL: ${name}`);
}

export const FRONTIER_MODEL = ORIGINAL_POOL.frontier;
export const ECONOMY_MODEL = ORIGINAL_POOL.economy;
export const ALLOWED_MODELS = ORIGINAL_POOL.allowed;

export function modelKey(model: Pick<ModelRef, "provider" | "id">): string {
  return `${model.provider}/${model.id}`;
}

type OpenRouterRouting = { allow_fallbacks: boolean; max_price: Record<string, number> };

/** Provider routing that Pi must send for a recovery model, configured through Pi `models.json`. */
export function requiredOpenRouterRouting(pool: ModelPool, model: Pick<ModelRef, "provider" | "id">): OpenRouterRouting | undefined {
  const entry = pool.providers.find(item => modelKey(item) === modelKey(model));
  return entry && "openRouterRouting" in entry ? entry.openRouterRouting as OpenRouterRouting : undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * True when `actual` carries every required no-fallback and zero-price field. Extra fields are allowed.
 * Prices must be JavaScript numbers equal to the requirement: booleans, strings (including "0" and
 * whitespace), arrays, objects and bigints are rejected rather than coerced. A requirement that is not
 * itself a no-fallback, all-zero-price object also fails closed.
 */
export function openRouterRoutingSatisfies(required: OpenRouterRouting, actual: unknown): boolean {
  if (!isPlainObject(required) || required.allow_fallbacks !== false || !isPlainObject(required.max_price)) return false;
  const requiredPrices = Object.entries(required.max_price);
  if (requiredPrices.length === 0 || !requiredPrices.every(([, value]) => typeof value === "number" && value === 0)) return false;
  if (!isPlainObject(actual) || actual.allow_fallbacks !== false || !isPlainObject(actual.max_price)) return false;
  const prices = actual.max_price;
  return requiredPrices.every(([key, value]) => typeof prices[key] === "number" && prices[key] === value);
}

/** Pi `models.json` content that applies the recovery routing as model configuration. */
export function recoveryModelsJson(pool: ModelPool) {
  const providers: Record<string, { modelOverrides: Record<string, { compat: { openRouterRouting: OpenRouterRouting } }> }> = {};
  for (const ref of pool.allowed) {
    const routing = requiredOpenRouterRouting(pool, ref);
    if (!routing) continue;
    const provider = providers[ref.provider] ??= { modelOverrides: {} };
    provider.modelOverrides[ref.id] = { compat: { openRouterRouting: routing } };
  }
  return { providers };
}

export function recoveryRegistryIsSafe(pool: ModelPool, model: {
  provider: string;
  id: string;
  baseUrl?: string;
  cost: { input: number; output: number; cacheRead: number; cacheWrite?: number };
  compat?: unknown;
}): boolean {
  if (pool.name !== "recovery") return true;
  const entry = pool.providers.find(item => modelKey(item) === modelKey(model));
  const routing = requiredOpenRouterRouting(pool, model);
  const compat = model.compat as { openRouterRouting?: unknown } | undefined;
  return !!entry && "baseUrl" in entry && model.baseUrl === entry.baseUrl &&
    [model.cost.input, model.cost.output, model.cost.cacheRead, model.cost.cacheWrite].every(rate => rate === 0) &&
    (!routing || openRouterRoutingSatisfies(routing, compat?.openRouterRouting));
}
