import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createAgentSessionRuntime, createAgentSessionServices, createAgentSessionFromServices, SessionManager, SettingsManager,
  type AgentSession, type ExtensionFactory, type ExtensionContext, type ExtensionUIContext,
} from "@earendil-works/pi-coding-agent";
import { getModel } from "@earendil-works/pi-ai/compat";
import { installRouter } from "../../extensions/router.ts";
import { FRONTIER_MODEL, modelKey, recoveryModelsJson, selectModelPool } from "../../src/models.ts";
import { POLICY } from "../../src/policy/config.ts";

const frontier = getModel("google", "gemini-3.5-flash");
const economy = getModel("groq", "openai/gpt-oss-20b");
const recoveryFrontier = getModel("openrouter", "nvidia/nemotron-3-ultra-550b-a55b:free");
const recoveryEconomy = getModel("nvidia", "nvidia/nemotron-3.5-lightning-30b-a3b");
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
    tool_calls: [{ index: 0, id: `call_${toolPath.replace(/[^a-zA-Z0-9]/g, "_")}`, type: "function",
      function: { name: "write", arguments: JSON.stringify({ path: toolPath, content: "fixture" }) } }],
  } : { content: "done" };
  return stream({
    id: "fixture", choices: [{ index: 0, delta, finish_reason: toolPath ? "tool_calls" : "stop" }],
    usage: { prompt_tokens: 50, completion_tokens: 5, total_tokens: 55 },
  });
}

type Transport = (url: string, signal: AbortSignal | null | undefined) => Response | Promise<Response>;
interface FixtureOptions {
  extensionMode?: ExtensionContext["mode"];
  ui?: Pick<ExtensionUIContext, "notify">;
  model?: typeof frontier | typeof economy | typeof recoveryFrontier | typeof recoveryEconomy;
  pool?: "original" | "recovery";
  usePoolPacing?: boolean;
  fileExtension?: boolean;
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
  keepRecentTokens?: number;
  systemPrompt?: string;
  omitChildRouter?: boolean;
  persisted?: boolean;
  /** Recovery only: write the Pi models.json routing override (default true). */
  recoveryRoutingConfig?: boolean | object;
}

async function fixture(transport: Transport, options: FixtureOptions = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "pi-router-runtime-"));
  directories.push(cwd);
  const trace = join(cwd, "trace.jsonl");
  const dispatches: string[] = [];
  const fetchInvocations: string[] = [];
  const errors: string[] = [];
  const payloads: unknown[] = [];
  vi.stubEnv("GEMINI_API_KEY", "local-test-key");
  vi.stubEnv("GROQ_API_KEY", options.groqAuth === false ? undefined : "local-test-key");
  vi.stubEnv("ROUTER_TRACE", trace);
  vi.stubEnv("ROUTER_MODEL_POOL", options.pool);
  if (options.pool === "recovery") {
    vi.stubEnv("OPENROUTER_API_KEY", "local-test-key");
    vi.stubEnv("NVIDIA_API_KEY", "local-test-key");
    // Pi applies the zero-price OpenRouter routing from its own model configuration.
    if (options.recoveryRoutingConfig !== false) writeFileSync(join(cwd, "models.json"), JSON.stringify(
      typeof options.recoveryRoutingConfig === "object" ? options.recoveryRoutingConfig : recoveryModelsJson(selectModelPool("recovery"))));
  }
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
    const payload = await request.json();
    signal.throwIfAborted();
    dispatches.push(request.url);
    payloads.push(payload);
    return transport(request.url, signal);
  });

  const settingsManager = SettingsManager.inMemory({
    cacheWarming: "off",
    compaction: { enabled: false, keepRecentTokens: options.keepRecentTokens },
    retry: { enabled: options.retryDelayMs !== undefined, maxRetries: 2, baseDelayMs: options.retryDelayMs ?? 10 },
  });
  const routerFactory: ExtensionFactory = pi => installRouter(pi, {
    deadlineMs: options.deadlineMs,
    minimumResponseMs: options.minimumResponseMs ?? (options.deadlineMs === undefined ? undefined : 1),
    now: options.now,
    providerIntervalMs: options.usePoolPacing ? undefined : provider => typeof options.intervalMs === "function" ? options.intervalMs(provider) : options.intervalMs ?? 0,
  });
  const runtime = await createAgentSessionRuntime(async target => {
    const extensionFactories = options.fileExtension || (options.omitChildRouter && target.sessionStartEvent?.reason === "new")
      ? []
      : options.observe ? [options.observe, routerFactory] : [routerFactory];
    const services = await createAgentSessionServices({
      cwd: target.cwd, agentDir: target.agentDir, settingsManager,
      resourceLoaderOptions: {
        extensionFactories,
        additionalExtensionPaths: options.fileExtension
          ? [new URL("../../extensions/router.ts", import.meta.url).pathname] : [],
        noSkills: true,
        systemPrompt: options.systemPrompt,
      },
    });
    // Resolve through Pi's registry so models.json overrides apply, as the CLI does for --model.
    const registered = services.modelRuntime.getModel(model.provider, model.id) ?? model;
    const result = await createAgentSessionFromServices({
      services, sessionManager: target.sessionManager, sessionStartEvent: target.sessionStartEvent,
      model: registered, thinkingLevel: "medium", tools: ["write"],
    });
    return { ...result, services, diagnostics: services.diagnostics };
  }, {
    cwd, agentDir: cwd,
    sessionManager: options.persisted ? SessionManager.create(cwd, join(cwd, "sessions")) : SessionManager.inMemory(cwd),
  });
  const unsupported = async () => { throw new Error("This lifecycle action is outside the fixture"); };
  async function bind(session: AgentSession) {
    // The runtime has already disposed the preceding session before rebinding.
    const previous = sessions.at(-1);
    if (previous && previous !== session) sessions.pop();
    sessions.push(session);
    await session.bindExtensions({
      mode: options.extensionMode ?? "print",
      uiContext: options.ui as ExtensionUIContext | undefined,
      onError: event => errors.push(event.error),
      commandContextActions: {
        waitForIdle: () => session.waitForIdle(),
        newSession: options => runtime.newSession(options),
        fork: unsupported, navigateTree: unsupported, switchSession: unsupported, reload: unsupported,
      },
    });
  }
  runtime.setRebindSession(bind);
  await bind(runtime.session);
  const records = () => readFileSync(trace, "utf8").trim().split("\n").map(line => JSON.parse(line));
  return { get session() { return runtime.session; }, runtime, records, dispatches, fetchInvocations, errors, cwd, payloads };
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

  it.each(["tui", "print", "json", "rpc"] as const)("delivers the settled receipt only to the interactive UI (%s)", async extensionMode => {
    const notify = vi.fn();
    let calls = 0;
    const s = await fixture(() => ++calls === 1 ? geminiWrite("receipt.txt") : gemini(), {
      extensionMode, ui: { notify },
    });
    await s.session.prompt("Write a fixture, then finish.");
    expect(s.dispatches).toHaveLength(2);
    expect(notify).toHaveBeenCalledTimes(extensionMode === "tui" ? 1 : 0);
    if (extensionMode === "tui") {
      const [message, level] = notify.mock.calls[0]!;
      expect(level).toBe("info");
      expect(message).toContain("Session reported usage cost: $0.00024.");
      expect(message).toContain("ESTIMATE — counterfactual, not measured spend or verified savings");
      expect(message).toContain("about $0.00024 at registry rates on the same reported token counts");
    }
    expect(s.records().filter(row => row.type === "receipt")).toHaveLength(0);
    await s.runtime.newSession();
    const receipts = s.records().filter(row => row.type === "receipt");
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({
      calls: 2, pinnedAEstimate: { label: "ESTIMATE — counterfactual, not measured spend or verified savings" },
    });
    expect(notify).toHaveBeenCalledTimes(extensionMode === "tui" ? 1 : 0);
    expect(s.errors).toEqual([]);
  });

  it("prices disjoint system, user, and tool inputs on the first and subsequent request", async () => {
    const systemPrompt = "SYSTEM " + "s".repeat(8000);
    const prompt = "USER " + "u".repeat(6000);
    const s = await fixture(() => gemini(), { systemPrompt });
    await s.session.prompt(prompt);
    await s.session.prompt("Follow-up.");
    const rows = s.records().filter(row => row.type === "decision");
    expect(s.payloads[0]).toMatchObject({
      systemInstruction: { parts: [{ text: expect.stringContaining(systemPrompt) }] },
      contents: [{ parts: [{ text: prompt }] }],
      tools: expect.arrayContaining([expect.objectContaining({ functionDeclarations: expect.any(Array) })]),
    });
    const disjointInput = Math.ceil(systemPrompt.length / 4) + Math.ceil(prompt.length / 4);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      const { localInputTokens, piContextTokens, totalInputTokens } = row.forecast;
      expect(totalInputTokens).toBeGreaterThan(disjointInput);
      expect(localInputTokens).toBeGreaterThan(disjointInput);
      expect(totalInputTokens).toBe(Math.max(localInputTokens, piContextTokens ?? 0));
    }
    expect(rows[1].forecast.piContextTokens).toBeLessThan(rows[1].forecast.localInputTokens);
  });

  it("blocks an initial dispatch when the summed input estimate exceeds the remaining budget", async () => {
    const s = await fixture(() => gemini(), {
      systemPrompt: "s".repeat(8000),
      observe: pi => {
        pi.on("before_agent_start", () => {
          pi.appendUsage({
            kind: "cache_warm", provider: "google", model: frontier.id,
            usage: { input: 100, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 100,
              cost: { input: 1.987, output: 0, cacheRead: 0, cacheWrite: 0, total: 1.987 } },
          });
        });
      },
    });
    await s.session.prompt("u".repeat(6000));
    expect(s.dispatches).toHaveLength(0);
    const admitted = s.records().find(row => row.type === "decision");
    expect(admitted.decision).toMatchObject({ action: "block", blockCode: "projected_budget" });
    expect(admitted.signals.sessionCostUsd + admitted.decision.estimatedCallCostUsd).toBeGreaterThan(2);
    expect(s.records()).not.toContainEqual(expect.objectContaining({ type: "provider_request" }));
  });

  it("blocks a warm admission after a final-context edit makes the request exceed budget", async () => {
    vi.stubEnv("ROUTER_GEMINI_CACHE_TTL_MS", "10000");
    let turns = 0;
    const s = await fixture(() => stream({
      candidates: [{ index: 0, content: { role: "model", parts: [{ text: "done" }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 40000, cachedContentTokenCount: 40000, candidatesTokenCount: 5, totalTokenCount: 40005 },
    }), {
      observe: pi => {
        pi.on("turn_start", () => { turns++; });
        pi.on("agent_settled", () => {
          if (turns !== 1) return;
          pi.appendUsage({
            kind: "cache_warm", provider: "google", model: frontier.id,
            usage: { input: 100, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 100,
              cost: { input: 1.97, output: 0, cacheRead: 0, cacheWrite: 0, total: 1.97 } },
          });
        });
        pi.on("context_with_system", event => {
          if (turns !== 2) return;
          let replaced = false;
          return { messages: event.messages.map(message => {
            if (message.role !== "user" || replaced) return message;
            replaced = true;
            return { ...message, content: "x".repeat(160000) };
          }) };
        });
      },
    });
    await s.session.prompt("u".repeat(160000));
    await s.session.prompt("Follow-up.");
    const decisions = s.records().filter(row => row.type === "decision");
    expect(decisions[1]).toMatchObject({
      forecast: { cacheMatch: true, modeledReuse: 40000 },
      decision: { action: "stay", economics: { stay: { cachedReadTokens: 40000 } } },
    });
    expect(s.dispatches).toHaveLength(1);
    const reprice = s.records().find(row => row.type === "dispatch_reprice" && row.callId === 2);
    expect(reprice).toMatchObject({
      admitted: { cachedReadTokens: 40000 }, revised: { cachedReadTokens: 0 },
      cacheStillEligible: false,
    });
    expect(reprice.sessionCostUsd + reprice.admitted.totalUsd).toBeLessThan(2);
    expect(reprice.sessionCostUsd + reprice.revised.totalUsd).toBeGreaterThan(2);
    expect(s.records()).toContainEqual(expect.objectContaining({
      type: "budget_or_policy_block", callId: 2, code: "projected_budget",
    }));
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


function geminiWrite(path: string) {
  return gemini([{ functionCall: { name: "write", args: { path, content: "fixture" } } }]);
}

function specification(cwd: string, relevantFiles: string[] = ["child.txt"]) {
  const path = join(cwd, "child.json");
  writeFileSync(path, JSON.stringify({
    objective: "CHILD_SPEC_SENTINEL",
    constraints: ["Keep the public contract"],
    relevantFiles,
    acceptanceCriteria: ["Create the expected artifact"],
  }));
  return path;
}

function expectProviderToolPair(payload: any) {
  if (payload.messages) {
    const callIndex = payload.messages.findIndex((message: any) =>
      message.role === "assistant" && message.tool_calls?.some((call: any) =>
        call.function.name === "write" && JSON.parse(call.function.arguments).path === "source-1.txt"
      )
    );
    expect(callIndex).toBeGreaterThanOrEqual(0);
    const call = payload.messages[callIndex].tool_calls.find((item: any) => item.function.name === "write");
    const results = payload.messages.map((message: any, index: number) => ({ message, index }))
      .filter(({ message }: any) => message.role === "tool" && message.tool_call_id === call.id);
    expect(call.id).toEqual(expect.any(String));
    expect(results).toHaveLength(1);
    expect(results[0].index).toBeGreaterThan(callIndex);
    expect(results[0].message.content).toContain("source-1.txt");
    return;
  }

  const parts = payload.contents.flatMap((content: any) =>
    content.parts.map((part: any) => ({ role: content.role, ...part }))
  );
  const callIndex = parts.findIndex((part: any) => part.role === "model" &&
    part.functionCall?.name === "write" && part.functionCall.args.path === "source-1.txt"
  );
  expect(callIndex).toBeGreaterThanOrEqual(0);
  const call = parts[callIndex].functionCall;
  const resultIndex = parts.findIndex((part: any) =>
    part.role === "user" && part.functionResponse?.name === call.name &&
    part.functionResponse.response?.output?.includes("source-1.txt")
  );
  expect(resultIndex).toBeGreaterThan(callIndex);
  const response = parts[resultIndex].functionResponse;
  // Pi's adapter requires IDs for the pinned Gemini 3.5 model.
  expect(call.id).toEqual(expect.any(String));
  expect(response.id).toBe(call.id);
  expect(parts.slice(callIndex + 1, resultIndex).some((part: any) =>
    part.functionCall || part.functionResponse
  )).toBe(false);
}

describe("Pi 1.8.0 context and session lifecycle", () => {
  it.each(["downgrade", "escalation"] as const)("preserves logical context and executes a tool after a live %s", async direction => {
    const downgrade = direction === "downgrade";
    let sourceCalls = 0;
    let destinationCalls = 0;
    const observed: Array<{ call: number; messages: unknown[] }> = [];
    let call = 0;
    const s = await fixture(url => {
      const google = !url.includes("api.groq.com");
      if (google === downgrade) {
        sourceCalls++;
        if (downgrade) return geminiWrite(`source-${sourceCalls}.txt`);
        return groq(sourceCalls === 1 ? "source-1.txt" : "auth/protected.txt");
      }
      destinationCalls++;
      if (destinationCalls === 1) return google ? geminiWrite("destination.txt") : groq("destination.txt");
      return google ? gemini() : groq();
    }, {
      model: downgrade ? frontier : economy,
      systemPrompt: "SYSTEM_INTEGRITY_SENTINEL",
      observe: pi => {
        pi.on("turn_start", () => { call++; });
        pi.on("context_with_system", event => {
          observed.push({ call, messages: structuredClone(event.messages) });
        });
      },
    });
    const originalId = s.session.sessionId;
    await s.session.prompt("Keep this USER_CONTEXT_SENTINEL and exercise the tool.");
    const events = s.records();
    const change = events.find(row => row.type === "switch_context");
    expect(change).toMatchObject({
      preserved: true,
      before: { sessionId: originalId },
      after: { sessionId: originalId },
      requestedModel: modelKey(downgrade ? economy : frontier),
      effectiveModel: modelKey(downgrade ? economy : frontier),
      requestedEffort: downgrade ? "low" : "high",
      effectiveEffort: downgrade ? "low" : "high",
    });
    const switchedDecision = events.find(row => row.type === "decision" && row.callId === change.callId);
    const { switch: coldSwitch } = switchedDecision.decision.economics;
    expect(coldSwitch.cachedReadTokens).toBe(0);
    expect(coldSwitch.uncachedInputTokens).toBe(switchedDecision.forecast.totalInputTokens);
    expect(switchedDecision.forecast.totalInputTokens).toBeGreaterThan(Math.ceil("USER_CONTEXT_SENTINEL".length / 4));
    expect(change.after).toEqual(change.before);
    expect(s.session.sessionId).toBe(originalId);

    const messages = observed.find(entry => entry.call === change.callId)?.messages as any[];
    const userIndex = messages.findIndex(message => message.role === "user");
    const historyIndex = messages.findIndex(message =>
      message.role === "assistant" && message.content.some((part: any) => part.type === "toolCall")
    );
    const toolCall = messages[historyIndex].content.find((part: any) => part.type === "toolCall");
    const resultIndex = messages.findIndex(message =>
      message.role === "toolResult" && message.toolCallId === toolCall.id
    );
    expect(JSON.stringify(messages.slice(0, userIndex))).toContain("SYSTEM_INTEGRITY_SENTINEL");
    expect(JSON.stringify(messages[userIndex])).toContain("USER_CONTEXT_SENTINEL");
    expect(historyIndex).toBeGreaterThan(userIndex);
    expect(resultIndex).toBeGreaterThan(historyIndex);
    expect(JSON.stringify(messages[resultIndex])).toContain("source-1.txt");

    const dispatchIndex = events.filter(row => row.type === "provider_request")
      .findIndex(row => row.callId === change.callId);
    const beforePayload = JSON.stringify(s.payloads[dispatchIndex - 1]);
    const afterPayload = JSON.stringify(s.payloads[dispatchIndex]);
    expect(events).toContainEqual(expect.objectContaining({
      callId: change.callId, type: "context", toolSchemaFingerprint: change.after.tools,
    }));
    for (const payload of [s.payloads[dispatchIndex - 1], s.payloads[dispatchIndex]] as any[]) {
      const declarations = payload.tools.flatMap((tool: any) =>
        tool.functionDeclarations ?? [tool.function]
      );
      expectProviderToolPair(payload);
      const write = declarations.find((tool: any) => tool.name === "write");
      expect(write.parameters ?? write.parametersJsonSchema).toMatchObject({
        properties: { path: expect.any(Object), content: expect.any(Object) },
      });
    }
    expect(beforePayload).not.toEqual(afterPayload);
    expect(Object.keys(s.payloads[dispatchIndex] as object)).toContain(downgrade ? "messages" : "contents");
    for (const payload of [beforePayload, afterPayload]) {
      expect(payload).toContain("SYSTEM_INTEGRITY_SENTINEL");
      expect(payload).toContain("USER_CONTEXT_SENTINEL");
      expect(payload).toContain("source-1.txt");
      expect(payload).toContain('"write"');
    }
    expect(events).toContainEqual(expect.objectContaining({
      callId: change.callId, type: "tool_outcome", tool: "write", failed: false,
    }));
    expect(readFileSync(join(s.cwd, "destination.txt"), "utf8")).toBe("fixture");
    expect(s.errors).toEqual([]);
  });

  it("performs Pi compaction and keeps cold context and task state after a failed response", async () => {
    let first = true;
    let summarizing = false;
    let failNext = false;
    const s = await fixture(() => {
      if (summarizing) return gemini([{ text: "COMPACTED_SUMMARY_SENTINEL" }]);
      if (failNext) {
        failNext = false;
        return new Response(JSON.stringify({ error: { code: 400, message: "fixture terminal error" } }), {
          status: 400, headers: { "content-type": "application/json" },
        });
      }
      if (first) {
        first = false;
        return geminiWrite("payments/ledger.txt");
      }
      return gemini([{ text: "retained assistant exchange" }]);
    }, { keepRecentTokens: 65 });
    await s.session.prompt("OLD_CONTEXT_SENTINEL " + "history ".repeat(80));
    await s.session.prompt("Middle history " + "details ".repeat(80));
    await s.session.prompt("RETAINED_USER_SENTINEL");
    const assistantSpend = s.records().filter(row => row.type === "usage")
      .reduce((total, row) => total + row.usage.cost.total, 0);
    const requestCount = s.records().filter(row => row.type === "provider_request").length;
    const dispatchCount = s.dispatches.length;
    summarizing = true;
    const compaction = await s.session.compact();
    summarizing = false;
    expect(compaction.summary).toContain("COMPACTED_SUMMARY_SENTINEL");
    const link = s.records().find(row => row.type === "compaction");
    expect(link).toMatchObject({
      sessionId: s.session.sessionId, firstKeptEntryId: compaction.firstKeptEntryId,
      reason: "manual", cacheAssumptionsReset: true,
    });
    expect(link.reportedCostUsd).toBeGreaterThan(0);
    expect(compaction.usage?.cost.total).toBeCloseTo(link.reportedCostUsd, 10);
    expect(s.dispatches).toHaveLength(dispatchCount + 1);
    expect(s.records().filter(row => row.type === "provider_request")).toHaveLength(requestCount);

    failNext = true;
    await s.session.prompt("First request after compaction fails.");
    const compactedPayload = JSON.stringify(s.payloads.at(-1));
    expect(compactedPayload).toContain("COMPACTED_SUMMARY_SENTINEL");
    expect(compactedPayload).toContain("RETAINED_USER_SENTINEL");
    expect(compactedPayload).toContain("retained assistant exchange");
    expect(compactedPayload).not.toContain("OLD_CONTEXT_SENTINEL");
    const failed = s.records().filter(row => row.type === "decision").at(-1);
    expect(s.records()).toContainEqual(expect.objectContaining({
      type: "provider_request", callId: failed.callId, sessionId: s.session.sessionId,
      compactionId: link.compactionId,
    }));
    expect(s.records()).toContainEqual(expect.objectContaining({
      type: "usage", callId: failed.callId, stopReason: "error",
    }));
    expect(failed.signals.sessionCostUsd).toBeCloseTo(assistantSpend + compaction.usage!.cost.total, 10);
    await s.session.prompt("Retry as a new user turn.");
    for (const row of [failed, s.records().filter(row => row.type === "decision").at(-1)]) {
      expect(row.signals).toMatchObject({
        compactionOccurred: true, estimatedPrefixTokens: 0, millisecondsSinceLastCall: null,
        touchedPaths: ["payments/ledger.txt"],
      });
      expect(row.decision.economics.cacheWarm).toBe(false);
    }
    expect(s.errors).toEqual([]);
    const evidence = s.records().filter(row =>
      row.type === "compaction" || (row.compactionId === link.compactionId &&
        ["decision", "context", "provider_request", "usage"].includes(row.type))
    ).map(row => row.type === "decision" ? {
      type: row.type, callId: row.callId, sessionId: row.sessionId, compactionId: row.compactionId,
      signals: row.signals, cacheWarm: row.decision.economics.cacheWarm,
    } : row.type === "usage" ? {
      type: row.type, callId: row.callId, sessionId: row.sessionId, compactionId: row.compactionId,
      stopReason: row.stopReason,
    } : row);
    controlledEvidence("compaction-policy-2.6.0.jsonl", evidence, s.cwd, {
      label: "controlled_test_not_heldout",
      source: "tests/integration/pi-runtime.test.ts: performs Pi compaction and keeps cold context and task state after a failed response",
      runtime: "Pi 1.8.0 with intercepted fetch; compaction and linked subsequent request events",
    });
  });

  it("creates a distinct cold child with inherited task cost and protected paths and delivers once", async () => {
    let first = true;
    const s = await fixture(() => {
      if (!first) return gemini();
      first = false;
      return geminiWrite("payments/ledger.txt");
    });
    const parentId = s.session.sessionId;
    await s.session.prompt("PARENT_HISTORY_SENTINEL");
    const spent = s.records().filter(row => row.type === "usage")
      .reduce((cost, row) => cost + row.usage.cost.total, 0);
    expect(spent).toBeGreaterThan(0);
    await s.session.prompt(`/route-subtask ${specification(s.cwd)}`);
    expect(s.session.sessionId).not.toBe(parentId);
    const childId = s.session.sessionId;
    const childStartIndex = s.records().findIndex(row => row.type === "fresh_subtask" && row.sessionId === childId);
    expect(childStartIndex).toBeGreaterThan(0);
    const childRecords = s.records().slice(childStartIndex);
    expect(childRecords[0]).toMatchObject({ parentSessionId: parentId, inheritedCostUsd: spent });
    expect(childRecords.find(row => row.type === "decision").signals).toMatchObject({
      freshSubtask: true, estimatedPrefixTokens: 0, millisecondsSinceLastCall: null,
      sessionCostUsd: spent, touchedPaths: ["payments/ledger.txt", "child.txt"],
    });
    const user = s.session.sessionManager.buildSessionProjection().messages.filter(message => message.role === "user");
    expect(user).toHaveLength(1);
    expect(JSON.stringify(user[0])).toContain("CHILD_SPEC_SENTINEL");
    const childPayload = JSON.stringify(s.payloads.at(-1));
    expect(childPayload).not.toContain("PARENT_HISTORY_SENTINEL");
    expect(childPayload.match(/CHILD_SPEC_SENTINEL/g)).toHaveLength(1);
    expect(s.records().filter(row => row.type === "subtask_delivered")).toHaveLength(1);

    await s.runtime.newSession();
    expect(s.session.sessionId).not.toBe(childId);
    await s.session.prompt("An unrelated new session.");
    expect(s.records().filter(row => row.type === "decision").at(-1).signals).toMatchObject({
      freshSubtask: false, sessionCostUsd: 0, touchedPaths: [],
    });
    expect(s.errors).toEqual([]);
  });

  it("enforces protected specification files before the first child dispatch", async () => {
    const s = await fixture(url => url.includes("api.groq.com") ? groq() : gemini(), { model: economy });
    await s.session.prompt("Parent with no protected paths.");
    await s.session.prompt(`/route-subtask ${specification(s.cwd, ["auth/session.ts"])}`);
    expect(s.dispatches.map(url => url.includes("api.groq.com"))).toEqual([true, false]);
    expect(s.records().filter(row => row.type === "decision").at(-1)).toMatchObject({
      signals: { freshSubtask: true, touchedPaths: ["auth/session.ts"] },
      decision: { action: "switch", policy: { requiresModelChange: true, appliedRules: ["P02"] } },
    });
    expect(s.errors).toEqual([]);
  });

  it("blocks the first child dispatch when the inherited task budget is exhausted", async () => {
    const s = await fixture(() => gemini([{ text: "expensive controlled response" }], 225_000));
    await s.session.prompt("Drive the budget to exhaustion.");
    await s.session.prompt(`/route-subtask ${specification(s.cwd)}`);
    expect(s.dispatches).toHaveLength(1);
    expect(s.records()).toContainEqual(expect.objectContaining({ type: "budget_or_policy_block", code: "session_budget" }));
  });

  it("rejects malformed specifications and respects cancelled session creation", async () => {
    const s = await fixture(() => gemini(), {
      observe: pi => { pi.on("session_before_switch", () => ({ cancel: true })); },
    });
    const id = s.session.sessionId;
    const malformed = join(s.cwd, "malformed.json");
    writeFileSync(malformed, JSON.stringify({ objective: 42, relevantFiles: ["test"] }));
    await s.session.prompt(`/route-subtask ${malformed}`);
    await s.session.prompt(`/route-subtask ${specification(s.cwd)}`);
    expect(s.session.sessionId).toBe(id);
    expect(s.dispatches).toEqual([]);
    expect(s.records().filter(row => row.type.startsWith("subtask_")).map(row => row.type))
      .toEqual(["subtask_rejected", "subtask_requested", "subtask_cancelled"]);
    expect(s.errors).toEqual([]);
  });

  it("withholds the specification when the replacement cannot acknowledge router initialization", async () => {
    const s = await fixture(() => gemini(), { omitChildRouter: true });
    const parentId = s.session.sessionId;
    await s.session.prompt(`/route-subtask ${specification(s.cwd)}`);
    expect(s.session.sessionId).not.toBe(parentId);
    expect(s.dispatches).toEqual([]);
    expect(s.session.sessionManager.buildSessionProjection().messages.filter(message => message.role === "user"))
      .toEqual([]);
    expect(s.records().filter(row => row.type === "subtask_initialization_failed")).toEqual([
      expect.objectContaining({ sessionId: s.session.sessionId }),
    ]);
    expect(s.records().filter(row => row.type === "subtask_delivered")).toEqual([]);
  });

});


describe("Pi 1.8.0 branch-local routing reconstruction", () => {
  function spend(records: any[]) {
    return records.filter(row => row.type === "usage").reduce((total, row) => total + row.usage.cost.total, 0);
  }

  it("resumes an ordinary session with spend and protected tool history, then isolates a new session", async () => {
    let first = true;
    const s = await fixture(() => {
      if (!first) return gemini();
      first = false;
      return geminiWrite("payments/ledger.txt");
    }, { persisted: true });
    await s.session.prompt("Record ordinary task spend and a protected path.");
    const sessionId = s.session.sessionId;
    const auditedCost = spend(s.records());
    expect(auditedCost).toBeGreaterThan(0);
    await s.runtime.switchSession(s.session.sessionFile!);
    await s.session.prompt("Continue the original branch.");
    const resumed = s.records().filter(row => row.type === "decision").at(-1);
    expect(resumed.sessionId).toBe(sessionId);
    expect(resumed.signals.sessionCostUsd).toBeCloseTo(auditedCost, 10);
    expect(resumed.signals).toMatchObject({
      touchedPaths: ["payments/ledger.txt"], estimatedPrefixTokens: 0, millisecondsSinceLastCall: null,
    });
    await s.runtime.newSession();
    await s.session.prompt("An unrelated task starts cold.");
    expect(s.records().filter(row => row.type === "decision").at(-1).signals).toMatchObject({
      sessionCostUsd: 0, touchedPaths: [], estimatedPrefixTokens: 0, millisecondsSinceLastCall: null,
    });
  });

  it("reconstructs only the selected fork branch and enforces its protected floor before dispatch", async () => {
    let googleCalls = 0;
    const s = await fixture(url => {
      if (url.includes("api.groq.com")) return groq();
      if (++googleCalls === 1) return geminiWrite("payments/ledger.txt");
      if (googleCalls === 3) return geminiWrite("auth/off-branch.txt");
      return gemini();
    }, { model: economy, persisted: true });
    await s.session.setModel(frontier);
    await s.session.prompt("Selected protected branch.");
    const branchLeaf = s.session.sessionManager.getLeafId()!;
    const selectedCost = spend(s.records());
    const parentId = s.session.sessionId;
    await s.session.prompt("Later history should not be copied.");
    expect(spend(s.records())).toBeGreaterThan(selectedCost);
    expect(await s.runtime.fork(branchLeaf, { position: "at" })).toMatchObject({ cancelled: false });
    expect(s.session.sessionId).not.toBe(parentId);
    const dispatchedBefore = s.dispatches.length;
    await s.session.prompt("First fork request must respect the floor.");
    const forked = s.records().filter(row => row.type === "decision").at(-1);
    expect(forked.signals.sessionCostUsd).toBeCloseTo(selectedCost, 10);
    expect(forked).toMatchObject({
      signals: { touchedPaths: ["payments/ledger.txt"], estimatedPrefixTokens: 0,
        millisecondsSinceLastCall: null, currentModel: { provider: "groq" } },
      decision: { action: "switch", policy: { requiresModelChange: true, appliedRules: ["P02"] } },
    });
    expect(s.dispatches.slice(dispatchedBefore).map(url => url.includes("api.groq.com"))).toEqual([false]);
  });

  it("resumes a child with the opening balance and one copy of its own spend", async () => {
    const s = await fixture(() => gemini(), { persisted: true });
    await s.session.prompt("Parent usage.");
    const parentCost = spend(s.records());
    await s.session.prompt(`/route-subtask ${specification(s.cwd, ["auth/child.ts"])}`);
    const childId = s.session.sessionId;
    const childCost = spend(s.records()) - parentCost;
    expect(parentCost).toBeGreaterThan(0);
    expect(childCost).toBeGreaterThan(0);
    await s.runtime.switchSession(s.session.sessionFile!);
    await s.session.prompt("Continue the child.");
    const resumed = s.records().filter(row => row.type === "decision").at(-1);
    expect(resumed.sessionId).toBe(childId);
    expect(resumed.signals.sessionCostUsd).toBeCloseTo(parentCost + childCost, 10);
    expect(resumed.signals).toMatchObject({ touchedPaths: ["auth/child.ts"], estimatedPrefixTokens: 0 });
    expect(s.records().filter(row => row.type === "subtask_delivered")).toHaveLength(1);

    const expectedForkCost = spend(s.records());
    await s.runtime.fork(s.session.sessionManager.getLeafId()!, { position: "at" });
    await s.session.prompt("Continue a fork of the child branch.");
    const forked = s.records().filter(row => row.type === "decision").at(-1);
    expect(forked.sessionId).not.toBe(childId);
    expect(forked.signals.sessionCostUsd).toBeCloseTo(expectedForkCost, 10);
    expect(forked.signals.touchedPaths).toEqual(["auth/child.ts"]);
  });

  it("reconstructs assistant history and reported compaction cost exactly once on resume", async () => {
    let summarizing = false;
    const s = await fixture(() => gemini(
      [{ text: summarizing ? "Controlled persisted summary" : "response" }],
      summarizing ? 391 : 5,
    ), { persisted: true, keepRecentTokens: 65 });
    await s.session.prompt("Older text " + "context ".repeat(100));
    await s.session.prompt("Middle history " + "details ".repeat(80));
    await s.session.prompt("Recent text");
    const assistantCost = spend(s.records());
    summarizing = true;
    const compaction = await s.session.compact();
    summarizing = false;
    const compactionCost = compaction.usage!.cost.total;
    expect(compactionCost).toBeGreaterThan(0);
    await s.runtime.switchSession(s.session.sessionFile!);
    await s.session.prompt("Continue after persistent compaction.");
    const resumed = s.records().filter(row => row.type === "decision").at(-1);
    expect(resumed.signals.sessionCostUsd).toBeCloseTo(assistantCost + compactionCost, 10);
    expect(resumed.signals).toMatchObject({ estimatedPrefixTokens: 0, millisecondsSinceLastCall: null });
    expect(resumed.compactionId).toBe(s.records().find(row => row.type === "compaction").compactionId);
  });

  it.each(["missing", "invalid"] as const)("blocks routed continuation with %s historical assistant usage", async kind => {
    const s = await fixture(() => gemini(), { persisted: true });
    await s.session.prompt("Save valid history.");
    const assistant = s.session.messages.find(message => message.role === "assistant");
    if (!assistant || assistant.role !== "assistant") throw new Error("Fixture has no assistant message");
    const edited = structuredClone(assistant);
    if (kind === "missing") Reflect.deleteProperty(edited, "usage");
    else edited.usage.cost.total = -1;
    const invalidId = s.session.sessionManager.appendMessage(edited);
    await s.runtime.switchSession(s.session.sessionFile!);
    await s.session.prompt("Historical accounting is incomplete.");
    expect(s.dispatches).toHaveLength(1);
    expect(s.records()).toContainEqual(expect.objectContaining({
      type: "historical_usage_invalid", entryIds: [invalidId],
    }));
    expect(s.records()).toContainEqual(expect.objectContaining({
      type: "budget_or_policy_block", code: "invalid_usage",
    }));
  });

  it("enforces the projected budget before the first resumed dispatch", async () => {
    const s = await fixture(() => gemini([{ text: "large recorded output" }], 221_900), { persisted: true });
    await s.session.prompt("Spend almost the entire routing budget.");
    const cost = spend(s.records());
    expect(cost).toBeGreaterThan(1.99);
    expect(cost).toBeLessThan(2);
    await s.runtime.switchSession(s.session.sessionFile!);
    await s.session.prompt("The projection should exceed the budget.");
    expect(s.dispatches).toHaveLength(1);
    expect(s.records()).toContainEqual(expect.objectContaining({
      type: "budget_or_policy_block", code: "projected_budget",
    }));
  });

  it("blocks manual requests after resuming an unacknowledged child and recovers in a clean session", async () => {
    const s = await fixture(() => gemini(), { persisted: true });
    await s.session.prompt("Create a valid persisted transcript.");
    s.session.sessionManager.appendCustomEntry("pi-model-router.subtask.v1", {
      id: "unacknowledged", parentId: "parent", childId: s.session.sessionId,
      costUsd: 0, invalidUsage: false, paths: ["auth/child.ts"],
    });
    await s.runtime.switchSession(s.session.sessionFile!);
    await s.session.prompt("/route off");
    await s.session.prompt("The failed handoff must not send even in manual mode.");
    expect(s.dispatches).toHaveLength(1);
    expect(s.records()).toContainEqual(expect.objectContaining({
      type: "budget_or_policy_block", code: "subtask_initialization", mode: "manual",
    }));
    await s.runtime.newSession();
    await s.session.prompt("Clean session recovery.");
    expect(s.dispatches).toHaveLength(2);
  });

});

it("reuses an observed prefix under a configured TTL and reconciles successful Pi usage", async () => {
  vi.stubEnv("ROUTER_GEMINI_CACHE_TTL_MS", "10000");
  let calls = 0;
  const s = await fixture(() => {
    const parts = ++calls === 1
      ? [{ functionCall: { name: "write", args: { path: "cache-fixture.txt", content: "fixture" } } }]
      : [{ text: "done" }];
    return stream({
      candidates: [{ index: 0, content: { role: "model", parts }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 100, cachedContentTokenCount: 25, candidatesTokenCount: 5, totalTokenCount: 105 },
    });
  });
  await s.session.prompt("Produce the cache fixture.");
  const decision = s.records().filter(row => row.type === "decision").at(-1);
  expect(decision.forecast).toMatchObject({ cacheMatch: true, modeledReuse: 25 });
  const { piContextTokens, localInputTokens, totalInputTokens } = decision.forecast;
  expect(piContextTokens).toBeGreaterThan(0);
  expect(totalInputTokens).toBe(Math.max(piContextTokens, localInputTokens, decision.signals.estimatedPrefixTokens));
  expect(decision.decision.economics.stay.cachedReadTokens).toBe(25);
  expect(s.records().filter(row => row.type === "usage").at(-1).reconciliation.absoluteUsd).toBeGreaterThanOrEqual(0);
});

it("accounts for a Pi auxiliary usage entry once, including when a session is reopened", async () => {
  let record = true;
  const s = await fixture(() => gemini(), {
    persisted: true,
    observe: pi => { pi.on("agent_settled", () => {
      if (!record) return;
      record = false;
      pi.appendUsage({
        kind: "cache_warm", provider: "google", model: frontier.id,
        usage: {
          input: 100, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 100,
          cost: { total: 0.00015, input: 0.00015, output: 0, cacheRead: 0, cacheWrite: 0 },
        },
      });
    }); },
  });
  await s.session.prompt("Record ordinary usage and a controlled auxiliary entry.");
  const ordinary = s.records().find(row => row.type === "usage").usage.cost.total;
  const file = s.session.sessionFile!;
  await s.runtime.switchSession(file);
  await s.session.prompt("Resume and check auxiliary accounting.");
  expect(s.records().filter(row => row.type === "auxiliary_usage")).toHaveLength(1);
  expect(s.records().filter(row => row.type === "decision").at(-1).signals.sessionCostUsd)
    .toBeCloseTo(ordinary + 0.00015, 10);
});

it("accounts for the Pi tree-navigation summary once across live use and reopening", async () => {
  let summary = false;
  const s = await fixture(() => gemini([{ text: summary ? "Tree summary fixture" : "done" }], summary ? 85 : 5), {
    persisted: true,
  });
  await s.session.prompt("Retained start");
  const target = s.session.sessionManager.getLeafId()!;
  await s.session.prompt("Branch being left");
  summary = true;
  const navigation = await s.session.navigateTree(target, { summarize: true });
  summary = false;
  expect(navigation.summaryEntry?.usage?.cost.total).toBeGreaterThan(0);
  expect(s.records().filter(row => row.type === "auxiliary_usage" && row.category === "branch_summary")).toHaveLength(1);
  const file = s.session.sessionFile!;
  await s.runtime.switchSession(file);
  await s.session.prompt("Resume the selected branch");
  const decision = s.records().filter(row => row.type === "decision").at(-1);
  const retainedCost = s.records().find(row => row.type === "usage").usage.cost.total;
  expect(decision.signals.sessionCostUsd).toBeCloseTo(retainedCost + navigation.summaryEntry!.usage!.cost.total, 12);
  expect(s.records().filter(row => row.type === "auxiliary_usage" && row.category === "branch_summary")).toHaveLength(1);
});

it.each(["pinned", "routed"] as const)("vetoes Pi cache warming for benchmark mode %s", async mode => {
  vi.stubEnv("ROUTER_BENCHMARK", "1");
  const s = await fixture(() => gemini(), { mode });
  expect(await s.session.extensionRunner.emitCacheWarmingDecision({
    type: "cache_warming_decision", action: "warm", warmCost: 0.01, missCost: 0.1, continuationProbability: 1,
  })).toBe("stop");
  expect(s.dispatches).toHaveLength(0);
});

describe("recovery pool with intercepted Pi transport", () => {
  it("keeps original selection as the default and rejects unknown pools", () => {
    expect(selectModelPool("original").allowed.map(modelKey)).toEqual([
      "google/gemini-3.5-flash", "groq/openai/gpt-oss-20b",
    ]);
    expect(selectModelPool("recovery").allowed.map(modelKey)).toEqual([
      "openrouter/nvidia/nemotron-3-ultra-550b-a55b:free", "nvidia/nvidia/nemotron-3.5-lightning-30b-a3b",
    ]);
    vi.stubEnv("ROUTER_MODEL_POOL", "unknown");
    expect(() => installRouter({} as Parameters<typeof installRouter>[0])).toThrow("Unknown ROUTER_MODEL_POOL");
  });

  it.each([recoveryFrontier, recoveryEconomy])("pins recovery model and medium effort for $provider", async model => {
    const s = await fixture(() => groq(), { pool: "recovery", model, mode: "pinned", fileExtension: true });
    await s.session.prompt("Pinned request");
    expect(s.dispatches).toHaveLength(1);
    expect(s.payloads[0]).toMatchObject({ model: model.id });
    expect(s.records()).toContainEqual(expect.objectContaining({
      type: "provider_request", model: modelKey(model), effort: "medium", modelPool: "recovery",
    }));
    if (model.provider === "openrouter") expect(s.payloads[0]).toMatchObject({
      provider: { allow_fallbacks: false, max_price: { prompt: 0, completion: 0, request: 0 } },
    });
    await s.session.setModel(frontier);
    await s.session.prompt("Drift outside the recovery pool");
    expect(s.dispatches).toHaveLength(1);
    expect(s.records()).toContainEqual(expect.objectContaining({ code: "pin_mismatch" }));
  });

  it.each(["rules", "adaptive"] as const)("keeps zero-cost stay and enforces the floor under %s", async engine => {
    let calls = 0;
    const s = await fixture(url => {
      if (url.includes("nvidia.com")) return groq("payments/recovery.txt");
      calls++;
      return groq(calls <= 3 ? `recovery-${calls}.txt` : undefined);
    }, { pool: "recovery", model: recoveryFrontier, engine });
    await s.session.prompt("Make three successful tool steps");
    expect(s.records().filter(row => row.type === "decision").at(-1)).toMatchObject({
      modelPool: "recovery",
      decision: { action: "stay", proposed: { model: { provider: "nvidia" } },
        economics: { preferSwitch: false, stay: { totalUsd: 0 }, switch: { totalUsd: 0 } } },
    });
    expect(s.dispatches.every(url => url.includes("openrouter.ai"))).toBe(true);
    await s.session.setModel(recoveryEconomy);
    await s.session.prompt("Attempt protected work");
    expect(s.records()).toContainEqual(expect.objectContaining({
      type: "decision", decision: expect.objectContaining({
        action: "switch", policy: expect.objectContaining({ appliedRules: ["P02"] }),
      }),
    }));
    expect(s.session.model?.provider).toBe("openrouter");
  });

  it("applies recovery pacing against the deadline and leaves unknown cache TTL cold", async () => {
    let time = 0;
    const s = await fixture(() => groq(), {
      pool: "recovery", model: recoveryFrontier, usePoolPacing: true, deadlineMs: 7000,
      minimumResponseMs: 3000, now: () => time,
    });
    await s.session.prompt("Establish recovery pacing history");
    await s.session.prompt("Following request has insufficient headroom");
    expect(s.dispatches).toHaveLength(1);
    expect(s.records().filter(row => row.type === "decision").at(-1)).toMatchObject({
      forecast: { cache: { [modelKey(recoveryFrontier)]: { ttlMs: null } } },
      decision: { action: "block", blockCode: "provider_not_ready",
        dispatch: { eligibleAtMs: { openrouter: 5000, nvidia: 0 } } },
    });
    time = 5000;
    await s.session.prompt("Eligible again");
    expect(s.dispatches).toHaveLength(2);
  });
  it("sends OpenRouter zero-price routing from Pi model configuration without rewriting the request", async () => {
    const s = await fixture(() => groq(), { pool: "recovery", model: recoveryFrontier });
    await s.session.prompt("Configured routing");
    expect(s.dispatches).toHaveLength(1);
    expect((s.payloads[0] as { provider: unknown }).provider).toEqual(
      recoveryModelsJson(selectModelPool("recovery")).providers.openrouter?.modelOverrides[recoveryFrontier.id]?.compat.openRouterRouting);
    const requests = s.records().filter(row => row.type === "provider_request" || row.type === "context");
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.every(row => row.mutation === "none")).toBe(true);
  });

  it.each([
    ["missing", false],
    ["fallback-permitting", { providers: { openrouter: { modelOverrides: { [recoveryFrontier.id]: { compat: { openRouterRouting: {
      allow_fallbacks: true, max_price: { prompt: 0, completion: 0, image: 0, audio: 0, request: 0 } } } } } } } }],
    ["nonzero-price", { providers: { openrouter: { modelOverrides: { [recoveryFrontier.id]: { compat: { openRouterRouting: {
      allow_fallbacks: false, max_price: { prompt: 0, completion: 0.5, image: 0, audio: 0, request: 0 } } } } } } } }],
  ] as const)("fails closed instead of repairing %s OpenRouter routing configuration", async (_kind, config) => {
    for (const mode of ["routed", "pinned"] as const) {
      const s = await fixture(() => { throw new Error("Unexpected recovery dispatch"); }, {
        pool: "recovery", model: recoveryFrontier, mode, recoveryRoutingConfig: config,
      });
      await s.session.prompt("Unsafe routing configuration");
      expect(s.dispatches).toEqual([]);
      expect(s.records()).toContainEqual(expect.objectContaining({ code: "recovery_registry_mismatch" }));
    }
  });

  it("blocks a recovery payload whose provider routing changed after configuration", async () => {
    const s = await fixture(() => { throw new Error("Unexpected recovery dispatch"); }, {
      pool: "recovery", model: recoveryFrontier, mode: "pinned",
      observe: pi => { pi.on("before_provider_request", event => {
        const payload = event.payload as { provider: { max_price: object } };
        return { ...payload, provider: { ...payload.provider, allow_fallbacks: true } };
      }); },
    });
    await s.session.prompt("Reject altered routing");
    expect(s.dispatches).toEqual([]);
    expect(s.records()).toContainEqual(expect.objectContaining({ code: "recovery_request_mismatch" }));
  });

  it("blocks a recovery payload with an injected alternate model before transport", async () => {
    const s = await fixture(() => { throw new Error("Unexpected recovery dispatch"); }, {
      pool: "recovery", model: recoveryFrontier, mode: "pinned",
      observe: pi => { pi.on("before_provider_request", event => ({
        ...(event.payload as object), models: ["unapproved/model"],
      })); },
    });
    await s.session.prompt("Reject alternate models");
    expect(s.dispatches).toEqual([]);
    expect(s.records()).toContainEqual(expect.objectContaining({ code: "recovery_request_mismatch" }));
  });

  it.each([
    ["endpoint", { baseUrl: "https://proxy.invalid/v1" }],
    ["tariff", {
      baseUrl: recoveryEconomy.baseUrl, apiKey: "$NVIDIA_API_KEY", api: "openai-completions" as const,
      models: [{
        id: recoveryEconomy.id, name: recoveryEconomy.name, reasoning: true, input: ["text" as const],
        cost: { input: 0.1, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: recoveryEconomy.contextWindow, maxTokens: recoveryEconomy.maxTokens,
        compat: recoveryEconomy.compat,
      }],
    }],
  ])("blocks every recovery mode before transport when the %s registry entry is unsafe", async (_kind, config) => {
    for (const mode of ["routed", "pinned"] as const) {
      let entry: { baseUrl: string; cost: { input: number } } | undefined;
      const s = await fixture(() => { throw new Error("Unexpected recovery dispatch"); }, {
        pool: "recovery", model: recoveryFrontier, mode,
        observe: pi => {
          pi.registerProvider("nvidia", config);
          pi.on("turn_start", (_event, ctx) => { entry = ctx.modelRegistry.find(recoveryEconomy.provider, recoveryEconomy.id); });
        },
      });
      await s.session.prompt("Unsafe recovery registry");
      expect(entry && (entry.baseUrl !== recoveryEconomy.baseUrl || entry.cost.input > 0)).toBe(true);
      expect(s.dispatches).toEqual([]);
      expect(s.records()).toContainEqual(expect.objectContaining({ code: "recovery_registry_mismatch" }));
    }
  });

  it.each(["routed", "pinned"] as const)("stops %s recovery after a nonzero reported cost", async mode => {
    const s = await fixture(() => stream({
      id: "fixture", choices: [{ index: 0, delta: { content: "done" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 50, completion_tokens: 5, total_tokens: 55, cost: 0.0001, is_byok: false },
    }), { pool: "recovery", model: recoveryFrontier, mode });
    await s.session.prompt("Provider reports a charge");
    expect(s.dispatches).toHaveLength(1);
    expect(s.records().find(row => row.type === "usage")).toMatchObject({ usage: { cost: { total: 0.0001 } } });
    expect(s.records()).toContainEqual(expect.objectContaining({ code: "recovery_nonzero_usage" }));
    await s.session.prompt("No further recovery request");
    expect(s.dispatches).toHaveLength(1);
    expect(s.records().filter(row => row.code === "recovery_nonzero_usage")).toHaveLength(2);
  });

  it("vetoes recovery compaction before its summary request", async () => {
    const s = await fixture(() => groq(), { pool: "recovery", model: recoveryFrontier, keepRecentTokens: 65 });
    await s.session.prompt("OLD_CONTEXT_SENTINEL " + "history ".repeat(80));
    await s.session.prompt("Middle history " + "details ".repeat(80));
    await s.session.prompt("Retained request");
    const dispatched = s.dispatches.length;
    await expect(s.session.compact()).rejects.toThrow("Compaction cancelled");
    expect(s.dispatches).toHaveLength(dispatched);
    expect(s.records()).toContainEqual(expect.objectContaining({
      type: "budget_or_policy_block", code: "recovery_summary_vetoed", source: "compaction",
    }));
    expect(s.records().filter(row => row.type === "compaction")).toEqual([]);
  });

  it("vetoes recovery tree summaries but allows navigation without a summary", async () => {
    const s = await fixture(() => groq(), { pool: "recovery", model: recoveryFrontier, persisted: true });
    await s.session.prompt("Retained start");
    const target = s.session.sessionManager.getLeafId()!;
    await s.session.prompt("Branch being left");
    const dispatched = s.dispatches.length;
    expect(await s.session.navigateTree(target, { summarize: true })).toMatchObject({ cancelled: true });
    expect(s.dispatches).toHaveLength(dispatched);
    expect(s.records()).toContainEqual(expect.objectContaining({
      type: "budget_or_policy_block", code: "recovery_summary_vetoed", source: "tree_summary",
    }));
    const plain = await s.session.navigateTree(target, { summarize: false });
    expect(plain.cancelled).toBe(false);
    expect(s.session.sessionManager.getLeafId()).toBe(target);
    expect(s.dispatches).toHaveLength(dispatched);
  });

});

// ---------------------------------------------------------------------------------------------
// Controlled-test evidence (not held-out results). These run a real Pi 1.8.0 AgentSession with
// intercepted fetch and synthetic provider responses. The normalized router traces are committed
// under evidence/controlled/ and regenerated with CONTROLLED_EVIDENCE_WRITE=1.
// ---------------------------------------------------------------------------------------------
const evidenceDirectory = new URL("../../evidence/controlled/", import.meta.url).pathname;

function normalizeTrace(rows: any[], cwd: string) {
  const ids = new Map<string, string>();
  const alias = (value: string, prefix: string) => {
    if (!ids.has(value)) ids.set(value, `<${prefix}-${[...ids.values()].filter(item => item.startsWith(`<${prefix}`)).length + 1}>`);
    return ids.get(value)!;
  };
  const timing = (key: string) => /(timestamp|Ms|ms|At|elapsed|Age|millisecondsSinceLastCall)$/i.test(key) &&
    !/^(cacheTtlMs|deadlineMs|minimumResponseMs|currentCacheTtlMs)$/.test(key);
  const visit = (value: any, key = "", inTiming = false): any => {
    if (Array.isArray(value)) return value.map(item => visit(item, key, inTiming));
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([name, child]) => [name, visit(child, name, inTiming || timing(name))]));
    }
    if (typeof value === "number" && (inTiming || timing(key))) return "<time>";
    if (typeof value !== "string") return value;
    if (key === "timestamp") return "<time>";
    if (/^(compactionId|firstKeptEntryId)$/.test(key) && /^[0-9a-f]{8}$/.test(value)) return alias(value, "entry");
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return alias(value, "id");
    if (/^[0-9a-f]{64}$/.test(value)) return alias(value, "hash");
    return value.split(cwd).join("<tmp>");
  };
  return rows.map(row => visit(row));
}

function controlledEvidence(name: string, rows: any[], cwd: string, header: object) {
  const text = [JSON.stringify(header), ...normalizeTrace(rows, cwd).map(row => JSON.stringify(row))].join("\n") + "\n";
  const path = join(evidenceDirectory, name);
  if (process.env.CONTROLLED_EVIDENCE_WRITE === "1") {
    mkdirSync(evidenceDirectory, { recursive: true });
    writeFileSync(path, text);
  }
  expect(readFileSync(path, "utf8")).toBe(text);
}

const THINKING = "PRIVATE_THINKING_SENTINEL";
function geminiThinkingWrite(path: string) {
  return gemini([
    { text: THINKING, thought: true, thoughtSignature: "c2lnbmF0dXJl" },
    { functionCall: { name: "write", args: { path, content: "fixture" } }, thoughtSignature: "c2lnbmF0dXJl" },
  ]);
}

describe("controlled evidence: switch loss, /route explanation, pinned-A estimate and sub-task spec", () => {
  it("records what a Gemini-to-Groq switch drops, and explains the decisions in plain words", async () => {
    let geminiCalls = 0;
    let groqCalls = 0;
    const s = await fixture(url => {
      if (url.includes("api.groq.com")) return ++groqCalls === 1 ? groq("destination.txt") : groq();
      geminiCalls++;
      return geminiThinkingWrite(`source-${geminiCalls}.txt`);
    });
    await s.session.prompt("Exercise the write tool until routing steps down.");
    const rows = s.records();
    const change = rows.find(row => row.type === "switch_context");
    expect(change).toMatchObject({ preserved: true, requestedModel: modelKey(economy), effectiveModel: modelKey(economy) });
    expect(change.after).toEqual(change.before); // session, system prompt, transcript and tool schemas unchanged
    expect(change.lost).toMatchObject({
      kind: "switch_loss", target: modelKey(economy),
      preserved: { userMessages: 1, toolResults: 3, assistantMessages: 3 },
      otherModelAssistantMessages: 3,
      thinkingBlocksDropped: 3, thinkingCharactersDropped: 3 * THINKING.length,
      toolCallThoughtSignaturesRemoved: 3, toolCallsEligibleForIdNormalization: 3, textSignaturesRemoved: 0,
    });
    expect(change.lost.localWarmPrefixTokensInvalidated).toBeGreaterThan(0);
    expect(change.lost.notes.join(" ")).toMatch(/remote cache is not cleared/);

    // Actual outgoing requests: Gemini was re-sent its own thinking and signatures; Groq gets neither.
    const requests = rows.filter(row => row.type === "provider_request");
    const switchIndex = requests.findIndex(row => row.callId === change.callId);
    const before = JSON.stringify(s.payloads[switchIndex - 1]);
    const after = JSON.stringify(s.payloads[switchIndex]);
    expect(before).toContain(THINKING);
    expect(before).toContain("thoughtSignature");
    expect(after).not.toContain(THINKING);
    expect(after).not.toContain("c2lnbmF0dXJl");
    expect(after).toContain("source-1.txt"); // the logical history and tool results are still sent
    expect(requests[switchIndex]).toMatchObject({
      mutation: "none", firstRequestAfterSwitch: { signatureFields: 0, thoughtParts: 0, reasoningFields: 0 },
    });

    // The switch decision priced the real alternative and policy permitted it.
    const decision = rows.find(row => row.type === "decision" && row.callId === change.callId).decision;
    expect(decision).toMatchObject({ action: "switch", alternative: { model: modelKey(economy), available: true, policyEligible: true, switchPermitted: true } });
    expect(decision.alternative.switchUsd).toBeCloseTo(decision.economics.switch.totalUsd, 12);
    const stayBefore = rows.find(row => row.type === "decision" && row.callId === 1).decision;
    expect(stayBefore).toMatchObject({ action: "stay", alternative: { model: modelKey(economy), policyEligible: false, policyRules: ["P03"], switchPermitted: false } });

    await s.session.prompt("/route");
    const route = s.records().filter(row => row.type === "route_command").at(-1);
    const text: string = route.explanation;
    expect(text).toContain(`switched from ${modelKey(frontier)} to ${modelKey(economy)} at low effort`);
    expect(text).toContain(`stayed on ${modelKey(frontier)}`);
    expect(text).toContain("P03 downgrade needs 3 successful steps");
    expect(text).toContain("Switching permitted by policy: yes");
    expect(text).toContain("Policy rules applied: none");
    const money = (value: number) => `$${Number(value.toPrecision(6))}`;
    expect(text).toContain(`stay ${money(decision.alternative.stayUsd)}; switch to ${modelKey(economy)} ${money(decision.alternative.switchUsd)}`);
    const switchedUsage = rows.find(row => row.type === "usage" && row.callId === change.callId);
    expect(text).toContain(`Reported usage cost of this call: ${money(switchedUsage.usage.cost.total)}`);
    expect(text).toContain("ESTIMATE — counterfactual, not measured spend or verified savings: pinned to google/gemini-3.5-flash");
    expect(text).toContain("This is not a measured saving.");
    expect(text).toContain("Turn routing off with /route off");
    expect(text.match(/^Call \d+:/gm)!.length).toBeLessThanOrEqual(5);

    // Pinned-A estimate: reported components repriced at Gemini's registry rates.
    const usage = s.records().filter(row => row.type === "usage");
    const expected = usage.reduce((sum, row) => sum + (row.usage.input * frontier.cost.input + row.usage.cacheRead * frontier.cost.cacheRead
      + row.usage.cacheWrite * frontier.cost.cacheWrite + row.usage.output * frontier.cost.output) / 1e6, 0);
    expect(route.pinnedAEstimate.label).toBe("ESTIMATE — counterfactual, not measured spend or verified savings");
    expect(route.pinnedAEstimate.componentRepricedUsd).toBeCloseTo(expected, 12);
    expect(route.pinnedAEstimate.callsRepriced).toBe(usage.length);
    expect(route.pinnedAEstimate.estimatedDifferenceUsd).toBeCloseTo(expected - route.reportedAssistantUsageCostUsd, 12);

    const all = readFileSync(join(s.cwd, "trace.jsonl"), "utf8");
    expect(all).not.toContain(THINKING); // counts only: no thinking text in the trace
    controlledEvidence("switch-loss-and-route-policy-2.6.0.jsonl", s.records(), s.cwd, {
      label: "controlled_test_not_heldout",
      source: "tests/integration/pi-runtime.test.ts: records what a Gemini-to-Groq switch drops, and explains the decisions in plain words",
      runtime: "real Pi 1.8.0 AgentSession; fetch intercepted; synthetic Gemini thinking parts and Groq responses",
      normalization: "timestamps, durations, session IDs, hashes and temp paths replaced by placeholders",
    });
    expect(s.errors).toEqual([]);
  });

  it("equals A's own reported cost when the session is pinned to A", async () => {
    const s = await fixture(() => gemini([{ text: "done" }], 40), { mode: "pinned" });
    await s.session.prompt("One pinned call.");
    await s.session.prompt("Another pinned call.");
    await s.session.prompt("/route");
    const route = s.records().filter(row => row.type === "route_command").at(-1);
    expect(route.pinnedAEstimate.componentRepricedUsd).toBeGreaterThan(0);
    expect(route.pinnedAEstimate.componentRepricedUsd).toBeCloseTo(route.reportedAssistantUsageCostUsd, 12);
    expect(route.pinnedAEstimate.estimatedDifferenceUsd).toBeCloseTo(0, 12);
    expect(route.pinnedAEstimatedCostUsd).toBeCloseTo(route.pinnedAEstimate.uncachedScenarioUsd, 12); // legacy field kept
    expect(route.explanation).toContain("ESTIMATE — counterfactual, not measured spend or verified savings");
    expect(route.explanation).toContain("No routing decisions yet.");
  });

  it("traces the sub-task specification by counts and starts the child from the written spec only", async () => {
    let first = true;
    const s = await fixture(() => {
      if (!first) return gemini();
      first = false;
      return geminiWrite("payments/ledger.txt");
    });
    await s.session.prompt("PARENT_HISTORY_SENTINEL");
    await s.session.prompt(`/route-subtask ${specification(s.cwd, ["child.txt", "auth/child.ts"])}`);
    const rows = s.records();
    const requested = rows.find(row => row.type === "subtask_requested");
    expect(requested).toMatchObject({
      specification: {
        fields: ["objective", "constraints", "relevantFiles", "acceptanceCriteria"],
        objectiveCharacters: "CHILD_SPEC_SENTINEL".length, constraints: 1, relevantFiles: 2,
        protectedRelevantFiles: 1, acceptanceCriteria: 1,
      },
      inherited: { invalidUsage: false, paths: 3, protectedPaths: 2 },
      excludedFromChild: { content: "parent transcript, thinking, tool results and model history" },
      childStartsCold: true,
    });
    expect(requested.inherited.costUsd).toBeGreaterThan(0);
    expect(requested.excludedFromChild.parentMessages).toBeGreaterThanOrEqual(3);
    const trace = readFileSync(join(s.cwd, "trace.jsonl"), "utf8");
    expect(trace).not.toContain("CHILD_SPEC_SENTINEL");
    expect(trace).not.toContain("PARENT_HISTORY_SENTINEL");
    const childPayload = JSON.stringify(s.payloads.at(-1));
    expect(childPayload).not.toContain("PARENT_HISTORY_SENTINEL");
    expect(childPayload.match(/CHILD_SPEC_SENTINEL/g)).toHaveLength(1);
    const childDecision = rows.filter(row => row.type === "decision").at(-1);
    expect(childDecision.signals).toMatchObject({ freshSubtask: true, estimatedPrefixTokens: 0, touchedPaths: ["payments/ledger.txt", "child.txt", "auth/child.ts"] });
    expect(childDecision.decision.economics.cacheWarm).toBe(false);
    controlledEvidence("subtask-handoff-policy-2.6.0.jsonl", rows, s.cwd, {
      label: "controlled_test_not_heldout",
      source: "tests/integration/pi-runtime.test.ts: traces the sub-task specification by counts and starts the child from the written spec only",
      runtime: "real Pi 1.8.0 AgentSession and newSession; fetch intercepted; synthetic Gemini responses",
      normalization: "timestamps, durations, session IDs, hashes and temp paths replaced by placeholders",
    });
    expect(s.errors).toEqual([]);
  });
});
