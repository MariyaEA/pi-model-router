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
