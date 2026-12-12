import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager,
  type AgentSession, type ExtensionFactory,
} from "@earendil-works/pi-coding-agent";
import { getModel } from "@earendil-works/pi-ai/compat";
import { installRouter } from "../../extensions/router.ts";
import { FRONTIER_MODEL, modelKey } from "../../src/models.ts";
import { POLICY } from "../../src/policy/config.ts";

const frontier = getModel("google", "gemini-3.5-flash");
const economy = getModel("groq", "openai/gpt-oss-20b");
const directories: string[] = [];
const sessions: AgentSession[] = [];

function startedSignal() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

function stream(...events: unknown[]) {
  return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}

function gemini(parts: object[] = [{ text: "done" }], output = 5) {
  return stream({
    candidates: [{ index: 0, content: { role: "model", parts }, finishReason: "STOP" }],
    usageMetadata: { promptTokenCount: 50, candidatesTokenCount: output, totalTokenCount: 50 + output },
  });
}

function groq(toolPath?: string) {
  const delta = toolPath ? {
    tool_calls: [{ index: 0, id: "call_fixture", type: "function",
      function: { name: "write", arguments: JSON.stringify({ path: toolPath, content: "fixture" }) } }],
  } : { content: "done" };
  return stream({
    id: "fixture", choices: [{ index: 0, delta, finish_reason: toolPath ? "tool_calls" : "stop" }],
    usage: { prompt_tokens: 50, completion_tokens: 5, total_tokens: 55 },
  });
}

type Transport = (url: string, signal: AbortSignal | null | undefined) => Response | Promise<Response>;
interface FixtureOptions {
  model?: typeof frontier | typeof economy;
  deadlineMs?: number;
  minimumResponseMs?: number;
  now?: () => number;
  intervalMs?: number | ((provider: string) => number);
  onFetch?: (request: Request) => Promise<Response>;
  groqAuth?: boolean;
  mode?: "routed" | "pinned" | "manual";
  engine?: "rules" | "adaptive";
  retryDelayMs?: number;
  observe?: ExtensionFactory;
}

async function fixture(transport: Transport, options: FixtureOptions = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "pi-router-runtime-"));
  directories.push(cwd);
  const trace = join(cwd, "trace.jsonl");
  const dispatches: string[] = [];
  const fetchInvocations: string[] = [];
  const errors: string[] = [];
  vi.stubEnv("GEMINI_API_KEY", "local-test-key");
  vi.stubEnv("GROQ_API_KEY", options.groqAuth === false ? undefined : "local-test-key");
  vi.stubEnv("ROUTER_TRACE", trace);
  vi.stubEnv("ROUTER_ENGINE", options.engine ?? "rules");
  vi.stubEnv("ROUTER_MODE", options.mode ?? "routed");
  const model = options.model ?? frontier;
  if (options.mode === "pinned") {
    vi.stubEnv("ROUTER_PIN_MODEL", modelKey(model));
    vi.stubEnv("ROUTER_PIN_EFFORT", "medium");
  }
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    fetchInvocations.push(request.url);
    if (options.onFetch) return options.onFetch(request);
    const signal = init?.signal ?? request.signal;
    signal.throwIfAborted();
    dispatches.push(request.url);
    return transport(request.url, signal);
  });

  const settingsManager = SettingsManager.inMemory({
    cacheWarming: "off",
    compaction: { enabled: false },
    retry: { enabled: options.retryDelayMs !== undefined, maxRetries: 2, baseDelayMs: options.retryDelayMs ?? 10 },
  });
  const routerFactory: ExtensionFactory = pi => installRouter(pi, {
    deadlineMs: options.deadlineMs,
    minimumResponseMs: options.minimumResponseMs ?? (options.deadlineMs === undefined ? undefined : 1),
    now: options.now,
    providerIntervalMs: provider => typeof options.intervalMs === "function" ? options.intervalMs(provider) : options.intervalMs ?? 0,
  });
  const resourceLoader = new DefaultResourceLoader({
    cwd, agentDir: cwd, settingsManager,
    extensionFactories: options.observe ? [options.observe, routerFactory] : [routerFactory],
    noSkills: true,
  });
  await resourceLoader.reload();
  const { session } = await createAgentSession({
    cwd, agentDir: cwd, model, thinkingLevel: "medium", settingsManager, resourceLoader,
    sessionManager: SessionManager.inMemory(cwd),
    tools: ["write"],
  });
  sessions.push(session);
  const unsupported = async () => { throw new Error("Session replacement is outside this fixture"); };
  await session.bindExtensions({
    mode: "print",
    onError: event => errors.push(event.error),
    commandContextActions: {
      waitForIdle: () => session.waitForIdle(),
      newSession: unsupported, fork: unsupported, navigateTree: unsupported,
      switchSession: unsupported, reload: unsupported,
    },
  });
  const records = () => readFileSync(trace, "utf8").trim().split("\n").map(line => JSON.parse(line));
  return { session, records, dispatches, fetchInvocations, errors, cwd };
}

afterEach(async () => {
  for (const session of sessions.splice(0)) {
    await session.abort();
    session.dispose();
  }
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("Pi 1.8.0 runtime with intercepted fetch", () => {
  it("completes a fast request and disarms the watchdog", async () => {
    const s = await fixture(() => gemini(), { deadlineMs: 160 });
    await s.session.prompt("Complete this request.");
    await sleep(180);
    expect(s.dispatches).toHaveLength(1);
    expect(s.records()).toContainEqual(expect.objectContaining({
      type: "usage", stopReason: "stop", providerLatencyMs: expect.any(Number),
    }));
    expect(s.records().filter(row => row.type === "turn_timeout")).toHaveLength(0);
    expect(s.errors).toEqual([]);
  });

  it.each([frontier, economy])("prevents exhausted pre-dispatch work for $provider", async model => {
    let ticks = 0;
    const s = await fixture(() => { throw new Error("Unexpected dispatch"); }, {
      model,
      now: () => ticks,
      observe: pi => { pi.on("before_provider_request", () => { ticks = POLICY.targetLatencyMs; }); },
    });
    await s.session.prompt("Exercise the pre-dispatch deadline.");
    expect(s.dispatches).toEqual([]);
    // Google enters Fetch with an already-aborted signal. Groq skips the Fetch call.
    expect(s.fetchInvocations).toHaveLength(model.provider === "google" ? 1 : 0);
    expect(s.records().filter(row => row.type === "turn_timeout")).toEqual([
      expect.objectContaining({ stage: "before_dispatch", limitMs: 15000, elapsedMs: 15000 }),
    ]);
    expect(s.errors).toEqual([]);
  });

  it("passes Google's pre-aborted Fetch call through Node without invoking its dispatcher", async () => {
    const nativeFetch = globalThis.fetch;
    const dispatch = vi.fn(() => { throw new Error("Native dispatcher must not be invoked"); });
    let ticks = 0;
    let rejectedAsAborted = false;
    const s = await fixture(() => { throw new Error("Unexpected simulated dispatch"); }, {
      now: () => ticks,
      observe: pi => { pi.on("before_provider_request", () => { ticks = POLICY.targetLatencyMs; }); },
      onFetch: async request => {
        const options = { signal: request.signal, dispatcher: { dispatch } };
        try {
          return await nativeFetch("http://127.0.0.1:1/", options);
        } catch (error) {
          rejectedAsAborted = request.signal.aborted && error === request.signal.reason;
          throw error;
        }
      },
    });
    await s.session.prompt("Expire before the Google Fetch call.");
    expect(s.fetchInvocations).toHaveLength(1);
    expect(rejectedAsAborted).toBe(true);
    expect(dispatch).not.toHaveBeenCalled();
    expect(s.records()).toContainEqual(expect.objectContaining({
      type: "turn_timeout", stage: "before_dispatch",
    }));
  });

  it.each([frontier, economy])("cancels a stalled $provider request, prevents a late tool, and recovers", async model => {
    let cancelled = false;
    let first = true;
    const reply = model.provider === "google" ? gemini : groq;
    const s = await fixture((_url, signal) => {
      if (!first) return reply();
      first = false;
      return new Promise<Response>((resolve) => {
        signal?.addEventListener("abort", () => {
          cancelled = true;
          resolve(model.provider === "google"
            ? gemini([{ functionCall: { name: "write", args: { path: "late.txt", content: "late" } } }])
            : groq("late.txt"));
        }, { once: true });
      });
    }, { model, deadlineMs: 150 });
    await s.session.prompt("Wait for a stalled response.");
    expect(cancelled).toBe(true);
    expect(s.records().filter(row => row.type === "turn_timeout")).toEqual([
      expect.objectContaining({ stage: "watchdog", limitMs: 150 }),
    ]);
    expect(s.records().filter(row => row.type === "tool_outcome")).toHaveLength(0);
    expect(() => readFileSync(join(s.cwd, "late.txt"))).toThrow();
    await s.session.prompt("Complete a new turn.");
    expect(s.dispatches).toHaveLength(2);
    expect(s.records().filter(row => row.type === "turn_timeout")).toHaveLength(1);
    expect(s.records().at(-1)).toEqual(expect.objectContaining({ type: "usage", stopReason: "stop" }));
    expect(s.errors).toEqual([]);
  });

  it.each([frontier, economy])("aborts an open $provider response body after headers", async model => {
    let bodyAborted = false;
    let stopBody: (() => void) | undefined;
    const s = await fixture((_url, signal) => new Response(new ReadableStream({
      start(controller) {
        const guard = setTimeout(() => controller.close(), 1000);
        const onAbort = () => {
          bodyAborted = true;
          stopBody?.();
          controller.close();
        };
        stopBody = () => {
          clearTimeout(guard);
          signal?.removeEventListener("abort", onAbort);
        };
        signal?.addEventListener("abort", onAbort, { once: true });
      },
      cancel() {
        bodyAborted = true;
        stopBody?.();
      },
    }), { headers: { "content-type": "text/event-stream" } }), { model, deadlineMs: 180 });

    await s.session.prompt("Wait for a stalled stream body.");
    expect(s.dispatches).toHaveLength(1);
    expect(bodyAborted).toBe(true);
    expect(s.records().filter(row => row.type === "turn_timeout")).toHaveLength(1);
    expect(s.records()).toContainEqual(expect.objectContaining({ type: "usage", stopReason: "aborted" }));
  });

  it("switches to ready Google instead of leaving Groq one millisecond to respond", async () => {
    let ticks = 0;
    const s = await fixture(url => url.includes("api.groq.com") ? groq() : gemini(), {
      model: economy, now: () => ticks, intervalMs: provider => provider === "groq" ? 65_000 : 0,
    });
    await s.session.prompt("Prime the economy cooldown.");
    ticks = 50_001;
    await s.session.prompt("Groq can dispatch at 65000 with a deadline of 65001.");
    expect(s.dispatches.map(url => url.includes("api.groq.com"))).toEqual([true, false]);
    expect(s.records()).toContainEqual(expect.objectContaining({
      decision: expect.objectContaining({
        action: "switch",
        proposed: expect.objectContaining({ model: expect.objectContaining({ provider: "groq" }) }),
        selectedModel: expect.objectContaining({ provider: "google" }),
        initialPolicy: { recommendation: expect.objectContaining({ model: expect.objectContaining({ provider: "groq" }) }),
          appliedRules: [], switchAllowed: false, requiresModelChange: false, blocked: false,
          reason: expect.any(String) },
        policy: expect.objectContaining({
          recommendation: expect.objectContaining({ model: expect.objectContaining({ provider: "google" }), effort: "medium" }),
        }),
        dispatch: { checkedAtMs: 50_001, deadlineAtMs: 65_001, minimumResponseMs: 5000,
          eligibleAtMs: { google: 50_001, groq: 65_000 } },
      }),
    }));
    expect(s.records().filter(row => row.type === "rate_limit_wait" || row.type === "turn_timeout")).toEqual([]);

    ticks = 65_000;
    await s.session.setModel(economy);
    await s.session.prompt("Economy cooldown has elapsed.");
    expect(s.dispatches.map(url => url.includes("api.groq.com"))).toEqual([true, false, true]);
  });

  it("rechecks headroom at payload handoff without charging cooldown for a blocked request", async () => {
    let ticks = 0;
    let consumeHeadroom = true;
    const s = await fixture(() => gemini(), {
      now: () => ticks, intervalMs: 13_000,
      observe: pi => { pi.on("before_provider_request", () => {
        if (consumeHeadroom) ticks = 10_001;
      }); },
    });
    await s.session.prompt("Consume admission headroom before the payload hook.");
    expect(s.dispatches).toEqual([]);
    expect(s.records()).toContainEqual(expect.objectContaining({ code: "provider_not_ready" }));
    expect(s.records().filter(row => row.type === "provider_request")).toEqual([]);

    consumeHeadroom = false;
    await s.session.prompt("The blocked attempt must not restart the provider cooldown.");
    expect(s.dispatches).toHaveLength(1);
    expect(s.records().filter(row => row.type === "rate_limit_wait")).toEqual([]);
  });

  it("blocks after pacing when elapsed time consumes the response reserve", async () => {
    let ticks = 0;
    let advanceDuringPacing = false;
    const s = await fixture(() => gemini(), {
      now: () => ticks,
      intervalMs: 40,
      observe: pi => { pi.on("before_provider_request", () => {
        if (advanceDuringPacing) setTimeout(() => { ticks = 10_001; }, 0);
      }); },
    });
    await s.session.prompt("Prime the Google cooldown.");
    advanceDuringPacing = true;
    await s.session.prompt("Pacing fits at admission but consumes the response reserve.");
    expect(s.records()).toContainEqual(expect.objectContaining({
      type: "rate_limit_wait", callId: 2, waitMs: 40,
    }));
    expect(s.records()).toContainEqual(expect.objectContaining({
      type: "budget_or_policy_block", callId: 2, code: "provider_not_ready",
      reason: "Remaining response headroom was consumed before dispatch",
    }));
    expect(s.dispatches).toHaveLength(1);
    expect(s.records().filter(row => row.type === "turn_timeout")).toEqual([]);

    advanceDuringPacing = false;
    await s.session.prompt("The blocked wait must not restart cooldown.");
    expect(s.dispatches).toHaveLength(2);
    expect(s.records().filter(row => row.type === "rate_limit_wait")).toHaveLength(1);
  });

  it("keeps frontier when an economical downgrade cannot dispatch within the deadline", async () => {
    let frontierCalls = 0;
    const s = await fixture(url => {
      if (url.includes("api.groq.com")) return groq();
      if (++frontierCalls > 3) return gemini();
      return gemini([{ functionCall: { name: "write", args: { path: "progress.txt", content: "step" } } }]);
    }, { model: economy, now: () => 100, intervalMs: provider => provider === "groq" ? 65_000 : 0 });

    await s.session.prompt("Record the economy dispatch.");
    await s.session.setModel(frontier);
    await s.session.prompt("Make three successful steps and consider downgrading.");
    const decision = s.records().filter(row => row.type === "decision").at(-1).decision;
    expect(decision).toMatchObject({
      action: "stay",
      proposed: { model: { provider: "groq" } },
      selectedModel: { provider: "google" },
      economics: { preferSwitch: true },
      dispatch: { eligibleAtMs: { google: 100, groq: 65_100 }, deadlineAtMs: 15_100 },
    });
    expect(decision).toMatchObject({
      proposed: { effort: "low" },
      policy: { recommendation: { effort: "low" } },
      plannedEffort: null,
    });
    expect(s.records().filter(row => row.type === "decision_applied").at(-1)).toMatchObject({
      model: modelKey(frontier), effectiveEffort: "medium",
    });
    expect(s.dispatches.filter(url => url.includes("api.groq.com"))).toHaveLength(1);
    expect(s.dispatches).toHaveLength(5);
    expect(s.records().filter(row => ["switch_result", "rate_limit_wait", "turn_timeout"].includes(row.type))).toEqual([]);
  });

  it("blocks mandatory frontier escalation when frontier is not ready", async () => {
    const s = await fixture(url => url.includes("api.groq.com") ? groq("payments/protected.txt") : gemini(), {
      now: () => 100, intervalMs: provider => provider === "google" ? 13_000 : 0, deadlineMs: 10_000,
    });
    await s.session.prompt("Record the frontier dispatch.");
    await s.session.setModel(economy);
    await s.session.prompt("Attempt a protected operation.");
    expect(s.dispatches).toHaveLength(2);
    expect(s.records()).toContainEqual(expect.objectContaining({
      decision: expect.objectContaining({
        action: "block", blockCode: "provider_not_ready",
        selectedModel: expect.objectContaining({ provider: "google" }),
        policy: expect.objectContaining({ appliedRules: ["P02"] }),
      }),
    }));
    expect(s.records().filter(row => ["switch_result", "rate_limit_wait", "turn_timeout"].includes(row.type))).toEqual([]);
    expect(s.records()).toContainEqual(expect.objectContaining({ type: "tool_policy_block", rule: "P02" }));
    expect(() => readFileSync(join(s.cwd, "payments/protected.txt"))).toThrow();
  });

  it("blocks immediately when both providers are cooling down after manual turns", async () => {
    const s = await fixture(url => url.includes("api.groq.com") ? groq() : gemini(), {
      mode: "manual", now: () => 100, deadlineMs: 10_000,
      intervalMs: provider => provider === "google" ? 13_000 : 65_000,
    });
    await s.session.prompt("Manual frontier request.");
    await s.session.setModel(economy);
    await s.session.prompt("Manual economy request.");
    await s.session.prompt("/route on");
    await s.session.prompt("Both providers are cooling down.");
    expect(s.dispatches).toHaveLength(2);
    expect(s.records()).toContainEqual(expect.objectContaining({
      decision: expect.objectContaining({
        action: "block", blockCode: "provider_not_ready",
        dispatch: { checkedAtMs: 100, deadlineAtMs: 10_100, minimumResponseMs: 1, eligibleAtMs: { google: 13_100, groq: 65_100 } },
      }),
    }));
    expect(s.records().filter(row => row.type === "rate_limit_wait" || row.type === "turn_timeout")).toEqual([]);
  });

  it("waits for an eligible provider when the required pacing fits within the deadline", async () => {
    const s = await fixture(() => gemini(), { deadlineMs: 500, intervalMs: 50 });
    await s.session.prompt("First request.");
    await s.session.prompt("Feasibly paced request.");
    expect(s.dispatches).toHaveLength(2);
    expect(s.records().filter(row => row.type === "rate_limit_wait")).toHaveLength(1);
    expect(s.records().filter(row => row.type === "turn_timeout")).toEqual([]);
  });

  it("distinguishes user cancellation from timeout and releases the watchdog", async () => {
    const started = startedSignal();
    const s = await fixture((_url, signal) => new Promise<Response>((resolve) => {
      signal?.addEventListener("abort", () => resolve(groq()), { once: true });
      started.resolve();
    }), { model: economy, deadlineMs: 350 });
    const prompt = s.session.prompt("Cancel this request.");
    await started.promise;
    await s.session.abort();
    await prompt;
    await sleep(370);
    expect(s.records().filter(row => row.type === "turn_timeout")).toHaveLength(0);
    expect(s.records()).toContainEqual(expect.objectContaining({ type: "usage", stopReason: "aborted" }));
  });

  it("counts Pi retry backoff against the original deadline", async () => {
    let retryScheduled = false;
    const s = await fixture(() => new Response(JSON.stringify({
      error: { code: 429, message: "Rate limit exceeded", status: "RESOURCE_EXHAUSTED" },
    }), { status: 429, headers: { "content-type": "application/json" } }),
    { deadlineMs: 180, retryDelayMs: 10_000 });
    const unsubscribe = s.session.subscribe(event => {
      if (event.type === "auto_retry_start") retryScheduled = true;
    });
    try {
      await s.session.prompt("Trigger a retry.");
      expect(retryScheduled).toBe(true);
      expect(s.dispatches).toHaveLength(1);
      expect(s.records().filter(row => row.type === "turn_timeout")).toHaveLength(1);
    } finally {
      unsubscribe();
    }
  });

  it("allows a Pi retry within the original budget and settles without a timeout", async () => {
    let calls = 0;
    const s = await fixture(() => ++calls > 1 ? gemini() : new Response(JSON.stringify({
      error: { code: 429, message: "Rate limit exceeded", status: "RESOURCE_EXHAUSTED" },
    }), { status: 429, headers: { "content-type": "application/json" } }),
    { deadlineMs: 500, retryDelayMs: 35 });
    await s.session.prompt("Retry a transient failure.");
    expect(s.dispatches).toHaveLength(2);
    const usage = s.records().filter(row => row.type === "usage");
    expect(usage.map(row => row.stopReason)).toEqual(["error", "stop"]);
    expect(usage[1].turnElapsedMs - usage[1].providerLatencyMs).toBeGreaterThanOrEqual(25);
    expect(s.records().filter(row => row.type === "turn_timeout")).toHaveLength(0);
  });

  it("switches live to economy, restores the manual selection, and can resume routing", async () => {
    let googleCalls = 0;
    let interval = 0;
    const s = await fixture(url => {
      if (url.includes("api.groq.com")) return groq();
      googleCalls++;
      return googleCalls <= 3
        ? gemini([{ functionCall: { name: "write", args: { path: "progress.txt", content: "step" } } }])
        : gemini();
    }, { intervalMs: () => interval });
    await s.session.setModel(frontier);
    s.session.setThinkingLevel("high");
    await s.session.prompt("Take three successful steps.");
    expect(s.dispatches.filter(url => url.includes("api.groq.com"))).toHaveLength(1);
    expect(s.session.model?.provider).toBe("groq");
    await s.session.prompt("/route off");
    expect(s.session.model?.provider).toBe("google");
    expect(s.session.thinkingLevel).toBe("high");
    interval = 10_000;
    const decisionCount = s.records().filter(row => row.type === "decision").length;
    await s.session.prompt("Manual request one.");
    await s.session.prompt("Manual request two.");
    expect(s.session.thinkingLevel).toBe("high");
    expect(s.records().filter(row => row.type === "decision")).toHaveLength(decisionCount);
    expect(s.records().filter(row => row.type === "rate_limit_wait")).toHaveLength(0);
    interval = 0;
    await s.session.prompt("/route on");
    await s.session.prompt("Routed request.");
    expect(s.records().filter(row => row.type === "decision")).toHaveLength(decisionCount + 1);
    expect(s.errors).toEqual([]);
  });

  it.each([frontier, economy])("keeps the $provider benchmark model and effort pinned", async model => {
    const s = await fixture(() => model.provider === "google" ? gemini() : groq(), {
      model, mode: "pinned", intervalMs: 10_000,
    });
    await s.session.prompt("/route on");
    await s.session.prompt("First pinned request.");
    await s.session.prompt("Second pinned request.");
    s.session.setThinkingLevel("high");
    await s.session.prompt("This effort mismatch must not dispatch.");
    await s.session.setModel(model.provider === "google" ? economy : frontier);
    s.session.setThinkingLevel("medium");
    await s.session.prompt("This model mismatch must not dispatch.");
    expect(s.dispatches).toHaveLength(2);
    expect(s.records().filter(row => row.type === "decision" || row.type === "rate_limit_wait")).toEqual([]);
    expect(s.records().filter(row => row.type === "provider_request")).toEqual([
      expect.objectContaining({ model: modelKey(model), effort: "medium" }),
      expect.objectContaining({ model: modelKey(model), effort: "medium" }),
    ]);
    expect(s.records().filter(row => row.code === "pin_mismatch")).toHaveLength(2);
  });

  it("rejects pinned effort drift introduced after turn admission", async () => {
    const s = await fixture(() => { throw new Error("Unexpected simulated dispatch"); }, {
      mode: "pinned",
      observe: pi => { pi.on("before_provider_request", () => { pi.setThinkingLevel("high"); }); },
    });
    await s.session.prompt("Change effective effort at the payload hook.");
    expect(s.dispatches).toEqual([]);
    expect(s.records()).toContainEqual(expect.objectContaining({
      type: "routing_disabled", mode: "pinned", effort: "medium",
    }));
    expect(s.records()).toContainEqual(expect.objectContaining({
      type: "budget_or_policy_block", code: "pin_mismatch", reason: "Benchmark pin changed before dispatch",
    }));
  });

  it.each(["rules", "adaptive"] as const)("enforces the same protected floor with the %s engine", async engine => {
    let first = true;
    const s = await fixture(url => {
      if (!url.includes("api.groq.com")) return gemini();
      if (!first) return groq();
      first = false;
      return groq("payments/protected.txt");
    }, { model: economy, engine });
    await s.session.prompt("Attempt a protected write.");
    expect(s.records()).toContainEqual(expect.objectContaining({ type: "tool_policy_block", rule: "P02" }));
    expect(s.dispatches).toHaveLength(2);
    expect(s.session.model?.provider).toBe(FRONTIER_MODEL.provider);
    expect(() => readFileSync(join(s.cwd, "payments/protected.txt"))).toThrow();
  });

  it("waits for an active turn to settle before committing manual mode", async () => {
    const started = startedSignal();
    const s = await fixture((_url, signal) => new Promise<Response>(resolve => {
      signal?.addEventListener("abort", () => resolve(gemini()), { once: true });
      started.resolve();
    }));
    const activePrompt = s.session.prompt("Hold the routed request.");
    await started.promise;
    await Promise.all([s.session.prompt("/route off"), activePrompt]);
    expect(s.records()).toContainEqual(expect.objectContaining({ type: "usage", stopReason: "aborted" }));
    expect(s.records().at(-1)).toEqual(expect.objectContaining({ type: "route_command", mode: "manual" }));
  });

  it("blocks a projected-budget overrun before dispatch and clears the block in manual mode", async () => {
    let calls = 0;
    const s = await fixture(() => ++calls === 1 ? gemini([{ text: "done" }], 221_900) : gemini());
    await s.session.prompt("Record a costly result.");
    await s.session.prompt("This request would exceed the estimated budget.");
    expect(s.dispatches).toHaveLength(1);
    expect(s.records()).toContainEqual(expect.objectContaining({
      type: "budget_or_policy_block", code: "projected_budget",
    }));
    await s.session.prompt("/route off");
    await s.session.prompt("Manual request after the block.");
    expect(s.dispatches).toHaveLength(2);
  });

  it("records a rejected live switch and prevents a request on the original model", async () => {
    const s = await fixture(() => gemini([
      { functionCall: { name: "write", args: { path: "progress.txt", content: "step" } } },
    ]), { groqAuth: false });
    await s.session.prompt("Attempt to route after three successful steps.");
    expect(s.dispatches).toHaveLength(3);
    expect(s.records()).toContainEqual(expect.objectContaining({
      type: "switch_result", success: false, failure: "rejected",
    }));
    expect(s.records()).toContainEqual(expect.objectContaining({
      type: "budget_or_policy_block", code: "model_change",
    }));
  });

});
