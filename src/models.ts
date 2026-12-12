import type { ModelRef } from "./types.js";

export const FRONTIER_MODEL: ModelRef = Object.freeze({
  provider: "openrouter",
  id: "nvidia/nemotron-3-ultra-550b-a55b:free",
  tier: "frontier",
});

export const ECONOMY_MODEL: ModelRef = Object.freeze({
  provider: "nvidia",
  id: "z-ai/glm-5.3-flash",
  tier: "economy",
});

export const ALLOWED_MODELS: readonly ModelRef[] =
  Object.freeze([
    FRONTIER_MODEL,
    ECONOMY_MODEL,
  ]);

export function modelKey(model: ModelRef): string {
  return `${model.provider}/${model.id}`;
}
