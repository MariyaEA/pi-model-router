import { ORIGINAL_POOL, type ModelPool } from "../models.js";
import type { DecisionEngine } from "../types.js";
import { RulesEngine } from "./rules-engine.js";
import { AdaptiveEngine } from "./adaptive-engine.js";

export function createEngine(name: string, pool: ModelPool = ORIGINAL_POOL): DecisionEngine {
  switch (name) {
    case "rules":
      return new RulesEngine(pool);

    case "adaptive":
      return new AdaptiveEngine(pool);

    default:
      throw new Error(`Unknown decision engine: ${name}`);
  }
}
