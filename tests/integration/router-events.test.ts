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
  vi.stubEnv("ROUTER_ENABLED", "true");
  vi.stubEnv("ROUTER_ENGINE", "rules");

  const events = new Map<string, any>();
  const commands = new Map<string, any>();

  const pi = {
    on: (name: string, fn: any) => events.set(name, fn),
    registerCommand: (name: string, cmd: any) =>
      commands.set(name, cmd.handler),
    setModel: vi.fn().mockResolvedValue(true),
    setThinkingLevel: vi.fn(),
  };

  router(pi as any);

  const ctx = {
    model: FRONTIER_MODEL,
    ui: { notify: vi.fn() },
    abort: vi.fn(),
    waitForIdle: vi.fn().mockResolvedValue(undefined),
    sessionManager: {
      getSessionFile: () => "parent-session.jsonl",
    },
    modelRegistry: {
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
      const newSession = vi.fn(async (options: any) => {
        await options.withSession({ sendUserMessage });
        return { cancelled: false };
      });

      await s.commands.get("route-subtask")(
        path, { ...s.ctx, newSession }
      );

      expect(newSession).toHaveBeenCalledOnce();
      expect(sendUserMessage).toHaveBeenCalledOnce();
      expect(sendUserMessage.mock.calls[0]?.[0])
        .toContain("File contains hello");

      await s.events.get("turn_start")({}, s.ctx);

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
});
