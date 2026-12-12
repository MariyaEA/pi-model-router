// What a same-session model switch loses, counted (never copied) from Pi's own transcript and the
// outgoing payload. Mirrors Pi 1.8.0 transformMessages (pi-ai/dist/api/transform-messages.js:84-130):
// for an assistant message from a different provider/api/model, thinking blocks are dropped, text
// signatures and tool-call thoughtSignatures are removed, and tool-call IDs may be renormalized.
// Only counts and lengths are recorded, so no task content enters the trace.

interface Block {
  type?: string;
  thinking?: string;
  redacted?: boolean;
  thinkingSignature?: string;
  textSignature?: string;
  thoughtSignature?: string;
}

interface TranscriptMessage {
  role?: string;
  provider?: string;
  api?: string;
  model?: string;
  content?: unknown;
}

export interface Target {
  provider: string;
  api: string;
  id: string;
}

export interface SwitchLoss {
  kind: "switch_loss";
  target: string;
  preserved: { messages: number; userMessages: number; toolResults: number; assistantMessages: number };
  otherModelAssistantMessages: number;
  thinkingBlocksDropped: number;
  thinkingCharactersDropped: number;
  textSignaturesRemoved: number;
  toolCallThoughtSignaturesRemoved: number;
  toolCallsEligibleForIdNormalization: number;
  localWarmPrefixTokensInvalidated: number;
  notes: readonly string[];
}

export const SWITCH_LOSS_NOTES = [
  "Counts mirror Pi 1.8.0 transformMessages for the target model; they describe what Pi sends next, the router changes nothing.",
  "Tool-call IDs are only renormalized if the target provider's normalizer changes them; this counts eligible calls, not changes.",
  "The local warm-prefix assumption is invalidated; the provider's own remote cache is not cleared by Pi or the router, it is simply not readable by another model.",
] as const;

function blocks(message: TranscriptMessage): Block[] {
  return Array.isArray(message.content) ? message.content as Block[] : [];
}

export function switchLoss(messages: readonly unknown[], target: Target, warmPrefixTokens: number): SwitchLoss {
  const items = messages as TranscriptMessage[];
  const loss: SwitchLoss = {
    kind: "switch_loss", target: `${target.provider}/${target.id}`,
    preserved: {
      messages: items.length,
      userMessages: items.filter(item => item.role === "user").length,
      toolResults: items.filter(item => item.role === "toolResult").length,
      assistantMessages: items.filter(item => item.role === "assistant").length,
    },
    otherModelAssistantMessages: 0, thinkingBlocksDropped: 0, thinkingCharactersDropped: 0,
    textSignaturesRemoved: 0, toolCallThoughtSignaturesRemoved: 0, toolCallsEligibleForIdNormalization: 0,
    localWarmPrefixTokensInvalidated: warmPrefixTokens, notes: SWITCH_LOSS_NOTES,
  };
  for (const message of items) {
    if (message.role !== "assistant") continue;
    const sameModel = message.provider === target.provider && message.api === target.api && message.model === target.id;
    if (sameModel) continue;
    loss.otherModelAssistantMessages++;
    for (const block of blocks(message)) {
      if (block.type === "thinking") {
        loss.thinkingBlocksDropped++;
        loss.thinkingCharactersDropped += typeof block.thinking === "string" ? block.thinking.length : 0;
      } else if (block.type === "text" && block.textSignature) {
        loss.textSignaturesRemoved++;
      } else if (block.type === "toolCall") {
        loss.toolCallsEligibleForIdNormalization++;
        if (block.thoughtSignature) loss.toolCallThoughtSignaturesRemoved++;
      }
    }
  }
  return loss;
}

export interface PayloadReasoningFields {
  kind: "outgoing_payload_reasoning_fields";
  signatureFields: number;
  thoughtParts: number;
  reasoningFields: number;
}

/** Provider-agnostic count of reasoning artefacts in an outgoing payload (keys only, no values). */
export function payloadReasoningFields(payload: unknown): PayloadReasoningFields {
  const counts: PayloadReasoningFields = { kind: "outgoing_payload_reasoning_fields", signatureFields: 0, thoughtParts: 0, reasoningFields: 0 };
  const visit = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      if (/signature$/i.test(key) && child) counts.signatureFields++;
      if (key === "thought" && child === true) counts.thoughtParts++;
      if ((key === "reasoning_content" || key === "reasoning" || key === "reasoning_details") && child && typeof child !== "object") counts.reasoningFields++;
      visit(child);
    }
  };
  visit(payload);
  return counts;
}
