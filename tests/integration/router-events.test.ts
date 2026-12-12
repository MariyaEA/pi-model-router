import { describe, it, expect, vi } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import router from "../../extensions/router.ts";
import { FRONTIER_MODEL, ECONOMY_MODEL } from "../../src/models.ts";

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "router-test-"));
  const trace = join(dir, "trace.jsonl");

  vi.stubEnv("ROUTER_TRACE", trace);
  vi.stubEnv("ROUTER_MODE", "routed");
  vi.stubEnv("ROUTER_ENGINE", "rules");

  const events = new Map<string, any>();
  const commands = new Map<string, any>();

  const pi = {
    on: (name: string, fn: any) => events.set(name, fn),
    registerCommand: (name: string, cmd: any) =>
      commands.set(name, cmd.handler),
    setModel: vi.fn().mockResolvedValue(true),
    setThinkingLevel: vi.fn(),
    getThinkingLevel: vi.fn().mockReturnValue("medium"),
    getActiveTools: () => [],
    getAllTools: () => [],
    appendEntry: vi.fn(),
  };

  router(pi as any);

  const ctx = {
    model: FRONTIER_MODEL,
    ui: { notify: vi.fn() },
    abort: vi.fn(),
    isIdle: () => true,
    waitForIdle: vi.fn().mockResolvedValue(undefined),
    sessionManager: {
      getSessionFile: () => "parent-session.jsonl",
      getSessionId: () => "parent-id",
      getEntries: () => [],
      getBranch: () => [],
      getHeader: () => null,
      buildSessionProjection: () => ({ messages: [] }),
    },
    modelRegistry: {
      hasConfiguredAuth: vi.fn().mockReturnValue(true),
      find: (provider: string, id: string) => ({
        provider, id,
        cost: {
          input: 1.5, output: 9,
          cacheRead: 0.15, cacheWrite: 1.5,
        },
      }),
    },
    getSystemPrompt: () => "Synthetic integration test",
    getContextUsage: () => ({ tokens: 100 }),
  };

  return {
    dir, events, commands, pi, ctx,
    records: () => readFileSync(trace, "utf8")
      .trim().split("\n").map(line => JSON.parse(line)),
    cleanup: () => {
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

describe("Router extension event integration", () => {
  it("disables routing decisions and emits a receipt", async () => {
    const s = setup();
    try {
      await s.commands.get("route")("off", s.ctx);
      await s.events.get("turn_start")({}, s.ctx);
      s.events.get("session_shutdown")();

      const records = s.records();
      expect(records.some(r =>
        r.type === "routing_disabled")).toBe(true);
      expect(records.some(r =>
        r.type === "decision")).toBe(false);
      expect(s.pi.setModel).not.toHaveBeenCalled();

      const receipt = records.find(r => r.type === "receipt");
      expect(receipt.enabled).toBe(false);
      expect(receipt.pinnedAEstimatedCostUsd).toBe(0);
    } finally { s.cleanup(); }
  });

  it("resets estimated cache state after compaction", async () => {
    const s = setup();
    try {
      s.events.get("session_compact")();
      await s.events.get("turn_start")({}, s.ctx);

      const records = s.records();
      const decision = records.find(r => r.type === "decision");
      expect(decision.signals.compactionOccurred).toBe(true);
      expect(decision.signals.estimatedPrefixTokens).toBe(0);
      expect(decision.signals.millisecondsSinceLastCall).toBeNull();
    } finally { s.cleanup(); }
  });

  it("starts a subtask using its written specification", async () => {
    const s = setup();
    try {
      const path = join(s.dir, "spec.json");
      writeFileSync(path, JSON.stringify({
        objective: "Create a synthetic answer file",
        constraints: ["Do not modify unrelated files"],
        relevantFiles: ["answer.txt"],
        acceptanceCriteria: ["File contains hello"],
      }));

      const sendUserMessage = vi.fn();
      const entries: unknown[] = [];
      const child = {
        ...s.ctx,
        sessionManager: {
          ...s.ctx.sessionManager,
          getSessionId: () => "child-id",
          getEntries: () => entries,
          getBranch: () => entries,
          appendCustomEntry: (customType: string, data: unknown) => entries.push({ type: "custom", customType, data }),
        },
      };
      const childEvents = new Map<string, any>();
      router({
        ...s.pi,
        on: (name: string, fn: any) => childEvents.set(name, fn),
        appendEntry: child.sessionManager.appendCustomEntry,
      } as any);
      const newSession = vi.fn(async (options: any) => {
        await options.setup(child.sessionManager);
        childEvents.get("session_start")({ reason: "new" }, child);
        await options.withSession({ ...child, sendUserMessage });
        return { cancelled: false };
      });

      await s.commands.get("route-subtask")(path, { ...s.ctx, newSession });

      expect(newSession).toHaveBeenCalledOnce();
      expect(sendUserMessage).toHaveBeenCalledOnce();
      expect(sendUserMessage.mock.calls[0]?.[0]).toContain("File contains hello");

      await childEvents.get("turn_start")({}, child);

      const records = s.records();
      const decision = records.find(r => r.type === "decision");
      expect(decision.signals.freshSubtask).toBe(true);
      expect(decision.signals.estimatedPrefixTokens).toBe(0);
      expect(decision.signals.touchedPaths).toContain("answer.txt");
    } finally { s.cleanup(); }
  });

  it("blocks economy-tier access to protected paths", () => {
    const s = setup();
    try {
      const result = s.events.get("tool_call")({
        input: { path: "payments/service.ts" },
        toolCallId: "synthetic-1",
      }, { ...s.ctx, model: ECONOMY_MODEL });

      expect(result.block).toBe(true);
      expect(result.reason).toContain("frontier");
    } finally { s.cleanup(); }
  });

  it("observes context without replacing messages", () => {
    const s = setup();
    try {
      const messages = [{ role: "user", content: "hello" }];
      const before = JSON.stringify(messages);

      const result = s.events.get("context_with_system")({
        messages,
      });

      expect(result).toBeUndefined();
      expect(JSON.stringify(messages)).toBe(before);
      expect(s.records().find(r => r.type === "context").mutation)
        .toBe("none");
    } finally { s.cleanup(); }
  });

  it("reports missing active model and pricing as explicit policy blocks", async () => {
    const s = setup();
    try {
      await s.events.get("turn_start")({}, { ...s.ctx, model: undefined });
      await s.events.get("turn_start")({}, { ...s.ctx, modelRegistry: { find: () => undefined } });
      expect(s.records().filter(record => record.type === "budget_or_policy_block")).toEqual([
        expect.objectContaining({ code: "active_model" }),
        expect.objectContaining({ code: "missing_pricing" }),
      ]);
      expect(s.ctx.abort).toHaveBeenCalledTimes(2);
    } finally { s.cleanup(); }
  });

  it("blocks invalid usage without recording it as valid cost", async () => {
    const s = setup();
    try {
      await s.events.get("turn_start")({}, s.ctx);
      s.events.get("message_end")({
        message: {
          role: "assistant", provider: "google", model: FRONTIER_MODEL.id, stopReason: "stop",
          usage: { input: -1, output: 2, cacheRead: 0, cacheWrite: 0,
            cost: { input: 0, output: 0.25, cacheRead: 0, cacheWrite: 0, total: 0.25 } },
        },
      }, s.ctx);
      await s.events.get("turn_start")({}, s.ctx);
      s.events.get("session_shutdown")();
      expect(s.records().filter(record => record.type === "invalid_usage")).toHaveLength(1);
      expect(s.records().filter(record => record.type === "usage")).toHaveLength(0);
      expect(s.records().filter(record => record.type === "budget_or_policy_block")).toEqual([
        expect.objectContaining({ code: "invalid_usage" }),
        expect.objectContaining({ code: "invalid_usage" }),
      ]);
      expect(s.records().at(-1).reportedCostUsd).toBe(0);
    } finally { s.cleanup(); }
  });

  it("reports a throwing model mutation and aborts before the provider hook", async () => {
    const s = setup();
    try {
      const ctx = { ...s.ctx, model: ECONOMY_MODEL };
      s.pi.setModel.mockRejectedValueOnce(new Error("Model setup failed"));
      s.events.get("tool_call")({
        input: { command: 'cat "payments/ledger.txt"' }, toolCallId: "protected-shell",
      }, ctx);
      await s.events.get("turn_start")({}, ctx);
      await s.events.get("before_provider_request")({ payload: {} }, ctx);
      expect(s.records()).toContainEqual(expect.objectContaining({
        type: "switch_result", success: false, failure: "exception",
      }));
      expect(s.records()).toContainEqual(expect.objectContaining({
        type: "budget_or_policy_block", code: "model_change",
      }));
      expect(s.records().filter(record => record.type === "provider_request")).toHaveLength(0);
      expect(s.ctx.abort).toHaveBeenCalledOnce();
    } finally { s.cleanup(); }
  });

  it("reports a failed manual restoration and keeps routed mode active", async () => {
    const s = setup();
    try {
      s.events.get("session_start")({}, s.ctx);
      s.pi.setModel.mockResolvedValueOnce(false);
      await s.commands.get("route")("off", { ...s.ctx, model: ECONOMY_MODEL });
      await s.events.get("turn_start")({}, s.ctx);
      expect(s.records()).toContainEqual(expect.objectContaining({
        type: "mode_change_failed", mode: "routed", reason: "selection_restoration_failed",
      }));
      expect(s.records()).toContainEqual(expect.objectContaining({ type: "decision" }));
    } finally { s.cleanup(); }
  });


  it("checks saved model authentication before interrupting an active run", async () => {
    const s = setup();
    try {
      s.events.get("session_start")({}, s.ctx);
      s.ctx.modelRegistry.hasConfiguredAuth.mockReturnValueOnce(false);
      await s.commands.get("route")("off", { ...s.ctx, model: ECONOMY_MODEL, isIdle: () => false });
      expect(s.ctx.abort).not.toHaveBeenCalled();
      expect(s.ctx.waitForIdle).not.toHaveBeenCalled();
      expect(s.records()).toContainEqual(expect.objectContaining({
        type: "mode_change_failed", mode: "routed",
        reason: "manual_selection_unavailable", activeRunAbortRequested: false,
      }));
    } finally { s.cleanup(); }
  });

  it("records that an active run was interrupted when restoration subsequently fails", async () => {
    const s = setup();
    try {
      s.events.get("session_start")({}, s.ctx);
      s.pi.setModel.mockRejectedValueOnce(new Error("Authentication changed"));
      const isIdle = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
      await s.commands.get("route")("off", { ...s.ctx, model: ECONOMY_MODEL, isIdle });
      expect(s.ctx.abort).toHaveBeenCalledOnce();
      expect(s.records()).toContainEqual(expect.objectContaining({
        type: "mode_change_failed", mode: "routed",
        reason: "selection_restoration_failed", activeRunAbortRequested: true,
      }));
    } finally { s.cleanup(); }
  });

});
