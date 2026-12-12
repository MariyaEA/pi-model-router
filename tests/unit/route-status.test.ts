import { describe, expect, it } from "vitest";
import { describeDecision, describeStatus, pinnedAEstimate, PINNED_A_LABEL, repriceAtA, type DecisionSummary } from "../../src/explain/route-status.ts";
import { switchLoss, payloadReasoningFields } from "../../src/context/switch-loss.ts";

const base: DecisionSummary = {
  callId: 1, action: "stay", fromModel: "google/gemini-3.5-flash", selectedModel: "google/gemini-3.5-flash", effort: "medium",
  engine: "rules", engineProposal: "google/gemini-3.5-flash at medium", reason: "Retain current model", appliedRules: [],
  stayUsd: 0.009843, alternativeModel: "groq/openai/gpt-oss-20b", alternativeUsd: 0.00045554, alternativeUnavailableReason: null,
  switchPermitted: false, alternativeRules: ["P03"], reportedCostUsd: 0,
};

describe("plain-language /route explanation", () => {
  it("explains a frozen-style stay with both estimates and the rule that forbids the cheaper switch", () => {
    const text = describeDecision(base);
    expect(text).toContain("Call 1: stayed on google/gemini-3.5-flash at medium effort.");
    expect(text).toContain("stay $0.009843; switch to groq/openai/gpt-oss-20b $0.00045554");
    expect(text).toContain("Switching permitted by policy: no (P03 downgrade needs 3 successful steps");
    expect(text).toContain("Reported usage cost of this call: $0.");
  });

  it("labels missing alternatives, blocks and pending usage instead of inventing numbers", () => {
    const text = describeDecision({ ...base, action: "block", alternativeModel: null, alternativeUsd: null, switchPermitted: null,
      alternativeRules: [], alternativeUnavailableReason: "The pool has no other allowed model", reportedCostUsd: null, appliedRules: ["P04"] });
    expect(text).toContain("blocked the call");
    expect(text).toContain("no alternative priced (The pool has no other allowed model)");
    expect(text).toContain("Switching permitted by policy: not assessed");
    expect(text).toContain("P04 budget");
    expect(text).toContain("not yet reported");
  });

  it("shows at most the latest five decisions and always labels the pinned-A figure", () => {
    const decisions = Array.from({ length: 7 }, (_, index) => ({ ...base, callId: index + 1 }));
    const text = describeStatus({
      mode: "routed", policyVersion: "2.5.0", engine: "rules", model: "google/gemini-3.5-flash", effort: "medium", decisions,
      calls: 7, switches: 0, modelMix: { "google/gemini-3.5-flash": 7 }, reportedCostUsd: 0.01, cacheHitRate: null,
      budgetRemainingUsd: 1.99, pinnedA: pinnedAEstimate("google/gemini-3.5-flash", 0.01, 0.02, 0.01, 7, true),
      manualSelection: "google/gemini-3.5-flash at medium effort",
    });
    expect(text.match(/^Call \d+:/gm)).toEqual(["Call 3:", "Call 4:", "Call 5:", "Call 6:", "Call 7:"]);
    expect(text).toContain(`${PINNED_A_LABEL}: pinned to google/gemini-3.5-flash, about $0.01; uncached scenario $0.02.`);
    expect(text).toContain("Estimated difference from reported usage (estimate): $0. This is not a measured saving.");
    expect(text).toContain("Cache hit rate: undefined");
  });

  it("reprices reported components at A's rates and reports unknown rates as null", () => {
    const usage = { input: 80_050, cacheRead: 167_554, cacheWrite: 0, output: 4_553 }; // frozen A copier totals
    const rates = { input: 1.5, output: 9, cacheRead: 0.15, cacheWrite: 0 };
    expect(repriceAtA(usage, rates).componentRepricedUsd).toBeCloseTo(0.1861851, 10); // equals A's reported cost
    expect(repriceAtA(usage, rates).uncachedScenarioUsd).toBeCloseTo(0.412383, 10); // the 1.0.0 receipt figure
    expect(repriceAtA({ input: 0, cacheRead: 0, cacheWrite: 1000, output: 0 }, { input: 2, output: 0, cacheRead: 0 }).componentRepricedUsd).toBe(0.002);
    expect(pinnedAEstimate("a", 1, 2, 1, 1, false)).toMatchObject({ componentRepricedUsd: null, uncachedScenarioUsd: null, estimatedDifferenceUsd: null });
  });
});

describe("switch loss accounting", () => {
  it("counts other-model thinking, signatures and tool calls without copying content", () => {
    const messages = [
      { role: "user", content: "secret task" },
      { role: "assistant", provider: "google", api: "google-generative-ai", model: "gemini-3.5-flash", content: [
        { type: "thinking", thinking: "abc", thinkingSignature: "s" }, { type: "text", text: "t", textSignature: "x" },
        { type: "toolCall", id: "1", thoughtSignature: "y" }] },
      { role: "toolResult", content: [] },
      { role: "assistant", provider: "groq", api: "openai-completions", model: "openai/gpt-oss-20b", content: [{ type: "thinking", thinking: "same" }] },
    ];
    const loss = switchLoss(messages, { provider: "groq", api: "openai-completions", id: "openai/gpt-oss-20b" }, 1200);
    expect(loss).toMatchObject({ otherModelAssistantMessages: 1, thinkingBlocksDropped: 1, thinkingCharactersDropped: 3,
      textSignaturesRemoved: 1, toolCallThoughtSignaturesRemoved: 1, toolCallsEligibleForIdNormalization: 1,
      localWarmPrefixTokensInvalidated: 1200, preserved: { messages: 4, userMessages: 1, toolResults: 1, assistantMessages: 2 } });
    expect(JSON.stringify(loss)).not.toContain("secret task");
    expect(payloadReasoningFields({ contents: [{ parts: [{ text: "x", thought: true, thoughtSignature: "s" }] }], messages: [{ reasoning_content: "r" }] }))
      .toEqual({ kind: "outgoing_payload_reasoning_fields", signatureFields: 1, thoughtParts: 1, reasoningFields: 1 });
  });
});
