import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isProtectedPath, protectedShellPaths } from "../policy/enforce.ts";

export const HISTORICAL_USAGE_INVALID = "pi-model-router.invalid-usage.v1";
export const SUBTASK_PATH = "pi-model-router.subtask.protected-path.v1";
export const SUBTASK_INVALID_USAGE = "pi-model-router.subtask.invalid-usage.v1";

type Branch = ReturnType<ExtensionContext["sessionManager"]["getBranch"]>;

export function validUsage(usage: unknown): boolean {
  if (!usage || typeof usage !== "object") return false;
  const record = usage as {
    input: number; output: number; cacheRead: number; cacheWrite: number;
    cost?: Record<string, number>;
  };
  return [record.input, record.output, record.cacheRead, record.cacheWrite]
    .every(value => Number.isSafeInteger(value) && value >= 0) &&
    Number.isSafeInteger(record.input + record.cacheRead + record.cacheWrite) &&
    ["total", "input", "output", "cacheRead", "cacheWrite"].every(key => {
      const value = record.cost?.[key];
      return value !== undefined && Number.isFinite(value) && value >= 0;
    });
}

export function restoreBranch(branch: Branch, openingCostUsd = 0, handoffId?: string) {
  let costUsd = openingCostUsd;
  let compactionId: string | undefined;
  const paths = new Set<string>();
  const invalidEntryIds = new Set<string>();

  for (const entry of branch) {
    if (entry.type === "custom") {
      const data = entry.data as { handoffId?: unknown; path?: unknown } | undefined;
      if (entry.customType === HISTORICAL_USAGE_INVALID ||
          (handoffId && data?.handoffId === handoffId && entry.customType === SUBTASK_INVALID_USAGE)) {
        invalidEntryIds.add(entry.id);
      }
      if (handoffId && data?.handoffId === handoffId && entry.customType === SUBTASK_PATH &&
          typeof data.path === "string" && isProtectedPath(data.path)) {
        paths.add(data.path);
      }
      continue;
    }

    let usage;
    if (entry.type === "compaction") {
      compactionId = entry.id;
      usage = entry.usage;
    } else if (entry.type === "usage" || entry.type === "branch_summary") {
      usage = entry.usage;
    } else if (entry.type === "message" && entry.message.role === "assistant") {
      usage = entry.message.usage;
      if (Array.isArray(entry.message.content)) {
        for (const part of entry.message.content) {
          if (part.type !== "toolCall") continue;
          const input = part.arguments;
          if (typeof input?.path === "string" && isProtectedPath(input.path)) paths.add(input.path);
          if (typeof input?.command === "string") {
            for (const path of protectedShellPaths(input.command)) paths.add(path);
          }
        }
      }
    } else {
      continue;
    }

    if (!usage || !validUsage(usage) || !Number.isFinite(costUsd + usage.cost.total)) {
      invalidEntryIds.add(entry.id);
    } else {
      costUsd += usage.cost.total;
    }
  }

  return { costUsd, paths, compactionId, invalidEntryIds: [...invalidEntryIds] };
}
