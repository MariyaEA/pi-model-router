import { createHash } from "node:crypto";

export function contextFingerprint(
  messages: unknown
): string {
  return createHash("sha256")
    .update(JSON.stringify(messages))
    .digest("hex");
}

export function verifyContextIntegrity(
  before: string,
  after: string
): boolean {
  return before === after;
}

export interface SubtaskSpec {
  objective: string;
  constraints: readonly string[];
  relevantFiles: readonly string[];
  acceptanceCriteria: readonly string[];
}

export function buildSubtaskPrompt(
  spec: SubtaskSpec
): string {
  if (
    !spec.objective.trim() ||
    spec.acceptanceCriteria.length === 0
  ) {
    throw new Error(
      "Subtask requires an objective and acceptance criteria"
    );
  }

  return [
    "# Subtask specification",
    "",
    "## Objective",
    spec.objective,
    "",
    "## Constraints",
    ...spec.constraints.map(value => `- ${value}`),
    "",
    "## Relevant files",
    ...spec.relevantFiles.map(value => `- ${value}`),
    "",
    "## Acceptance criteria",
    ...spec.acceptanceCriteria.map(value => `- ${value}`),
  ].join("\n");
}

export function parseSubtaskSpec(value: unknown): SubtaskSpec {
  if (!value || typeof value !== "object") throw new Error("Expected a subtask specification object");
  const { objective, constraints, relevantFiles, acceptanceCriteria } = value as Record<string, unknown>;
  const strings = (field: unknown): field is string[] =>
    Array.isArray(field) && field.every(item => typeof item === "string" && item.trim().length > 0);
  if (typeof objective !== "string" || !objective.trim() ||
      !strings(constraints) || !strings(relevantFiles) ||
      !strings(acceptanceCriteria) || !acceptanceCriteria.length) {
    throw new Error("Subtask requires an objective, constraints, relevant files, and nonempty acceptance criteria");
  }
  return { objective, constraints, relevantFiles, acceptanceCriteria };
}
