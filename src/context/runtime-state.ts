import type {
  ModelRef,
  RoutingSignals,
} from "../types.js";

export class RuntimeState {
  private paths = new Set<string>();
  private toolFailures = 0;
  private testFailures = 0;
  private successes = 0;
  private prefixTokens = 0;
  private lastCallAt: number | null = null;
  private compacted = false;
  private freshSubtask = false;
  private costUsd = 0;

  recordPath(path: string): boolean {
    if (!path.trim() || this.paths.has(path)) return false;
    this.paths.add(path);
    return true;
  }

  recordToolResult(
    failed: boolean,
    isTest = false
  ): void {
    if (failed) {
      this.successes = 0;

      if (isTest) {
        this.testFailures++;
      } else {
        this.toolFailures++;
      }

      return;
    }

    this.successes++;

    if (isTest) {
      this.testFailures = 0;
    } else {
      this.toolFailures = 0;
    }
  }

  recordUsage(
    prefixTokens: number,
    costUsd: number,
    timestamp = Date.now()
  ): void {
    if (
      !Number.isFinite(prefixTokens) ||
      prefixTokens < 0
    ) {
      throw new Error("Invalid provider usage");
    }

    this.recordCost(costUsd);
    this.prefixTokens = prefixTokens;
    this.lastCallAt = timestamp;
    this.compacted = false;
    this.freshSubtask = false;
  }

  recordCost(costUsd: number): void {
    if (!Number.isFinite(this.costUsd + costUsd) || costUsd < 0) {
      throw new Error("Invalid provider cost");
    }
    this.costUsd += costUsd;
  }

  invalidatePrefix(): void {
    this.prefixTokens = 0;
    this.lastCallAt = null;
  }

  recordCompaction(): void {
    this.invalidatePrefix();
    this.compacted = true;
  }

  recordFreshSubtask(): void {
    this.invalidatePrefix();
    this.freshSubtask = true;
    this.toolFailures = 0;
    this.testFailures = 0;
    this.successes = 0;
  }

  snapshot(
    currentModel: ModelRef,
    now = Date.now()
  ): RoutingSignals {
    return {
      currentModel,
      touchedPaths: [...this.paths],
      consecutiveToolFailures: this.toolFailures,
      consecutiveTestFailures: this.testFailures,
      successfulSteps: this.successes,
      estimatedPrefixTokens: this.prefixTokens,
      millisecondsSinceLastCall:
        this.lastCallAt === null
          ? null
          : Math.max(0, now - this.lastCallAt),
      compactionOccurred: this.compacted,
      freshSubtask: this.freshSubtask,
      sessionCostUsd: this.costUsd,
    };
  }
}
