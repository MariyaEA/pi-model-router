import { describe, expect, it } from "vitest";

import {
  contextFingerprint,
  verifyContextIntegrity,
  buildSubtaskPrompt,
} from "../../src/context/integrity.js";

describe("Context integrity", () => {
  it("recognizes unchanged context", () => {
    const messages = [
      { role: "system", content: "Follow policy" },
      { role: "user", content: "Fix the bug" },
    ];

    expect(verifyContextIntegrity(
      contextFingerprint(messages),
      contextFingerprint(structuredClone(messages))
    )).toBe(true);
  });

  it("detects changed system instructions", () => {
    expect(verifyContextIntegrity(
      contextFingerprint([{ role: "system", content: "A" }]),
      contextFingerprint([{ role: "system", content: "B" }])
    )).toBe(false);
  });

  it("detects removed conversation messages", () => {
    expect(verifyContextIntegrity(
      contextFingerprint([{ role: "user", content: "Task" }]),
      contextFingerprint([])
    )).toBe(false);
  });

  it("builds an explicit written subtask specification", () => {
    const prompt = buildSubtaskPrompt({
      objective: "Fix the failing parser",
      constraints: ["Preserve public API"],
      relevantFiles: ["src/parser.ts"],
      acceptanceCriteria: ["All parser tests pass"],
    });

    expect(prompt).toContain("Fix the failing parser");
    expect(prompt).toContain("Preserve public API");
    expect(prompt).toContain("src/parser.ts");
    expect(prompt).toContain("All parser tests pass");
  });

  it("rejects subtasks without acceptance criteria", () => {
    expect(() => buildSubtaskPrompt({
      objective: "Fix bug",
      constraints: [],
      relevantFiles: [],
      acceptanceCriteria: [],
    })).toThrow();
  });
});
