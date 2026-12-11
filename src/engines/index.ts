import type { DecisionEngine } from "../types.js";
import { RulesEngine } from "./rules-engine.js";
import { AdaptiveEngine } from "./adaptive-engine.js";

export function createEngine(name: string): DecisionEngine {
  switch (name) {
    case "rules":
      return new RulesEngine();

    case "adaptive":
      return new AdaptiveEngine();

    default:
      throw new Error(`Unknown decision engine: ${name}`);
  }
}
