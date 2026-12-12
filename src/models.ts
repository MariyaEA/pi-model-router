import type { ModelRef } from "./types.js";

export const FRONTIER_MODEL: ModelRef = Object.freeze({
  provider: "google",
  id: "gemini-3.5-flash",
  tier: "frontier",
});

export const ECONOMY_MODEL: ModelRef = Object.freeze({
  provider: "groq",
  id: "openai/gpt-oss-20b",
  tier: "economy",
});

export const ALLOWED_MODELS: readonly ModelRef[] =
  Object.freeze([
    FRONTIER_MODEL,
    ECONOMY_MODEL,
  ]);

export function modelKey(model: Pick<ModelRef, "provider" | "id">): string {
  return `${model.provider}/${model.id}`;
}
