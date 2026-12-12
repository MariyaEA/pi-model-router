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

export function recoveryRegistryIsSafe(pool: ModelPool, model: {
  provider: string;
  id: string;
  baseUrl?: string;
  cost: { input: number; output: number; cacheRead: number; cacheWrite?: number };
}): boolean {
  if (pool.name !== "recovery") return true;
  const entry = pool.providers.find(item => modelKey(item) === modelKey(model));
  return !!entry && "baseUrl" in entry && model.baseUrl === entry.baseUrl &&
    [model.cost.input, model.cost.output, model.cost.cacheRead, model.cost.cacheWrite].every(rate => rate === 0);
}
