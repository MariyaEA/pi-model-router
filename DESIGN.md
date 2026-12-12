# Routed Pi harness: design

**Setup:** Pi 1.8.0 and Harbor 0.28.0, using the adapter `benchmarks.harbor_adapter:RoutedPi`. The router is one extension, [extensions/router.ts](extensions/router.ts). The frozen results came from `000e4fe` (policy 1.0.0). This document describes the current code (policy 2.4.0, [POLICY.md](POLICY.md)).

## Engines and interface

Both engines implement `DecisionEngine.recommend(signals) → {model, effort, confidence, reason}` ([src/types.ts](src/types.ts)), and `createEngine` picks one. Neither calls an LLM; Jev was not used. [RulesEngine](src/engines/rules-engine.ts) escalates after 2 consecutive tool or test failures and steps down after 3 successful steps. [AdaptiveEngine](src/engines/adaptive-engine.ts) escalates at risk ≥ 4 (2 × tool + 3 × test failures) and steps down at risk 0 after 3 successes. [RoutingCoordinator.decide](src/routing/coordinator.ts) then applies, in order, `enforcePolicy` ([src/policy/enforce.ts](src/policy/enforce.ts)), switch economics, provider readiness and the projected budget.

## Routing levels

| Level | Context the model receives | Cost |
|---|---|---|
| Same-session switch: Pi `setModel` / `setThinkingLevel`, effective at the next LLM call | Pi's full transcript, never edited by the router | The new model reads the whole prefix cold |
| Fresh sub-task: `/route-subtask` via `newSession.setup` | Only the written spec (`buildSubtaskPrompt`) | A short cold prefix; spend and protected paths are inherited |

## Switch cost

[estimateSwitch](src/economics/estimator.ts) prices uncached input, cache reads, cache writes and output for both staying and switching.

- **Warm vs cold:** a stay counts as warm only if the session, model and prefix all match, a cache read was observed, and a configured TTL is still running. A switch is always cold. Provider TTLs are unknown, so without `ROUTER_*_CACHE_TTL_MS` every stay is cold.
- **Output:** [forecastOutput](src/economics/forecast.ts) uses the p75 of the model's last 8 outputs, or 1,000 tokens when there are none.
- **Cache writes:** both pools cache implicitly, so a cold prefix is priced as uncached input with no write premium. This is deliberate. [fromRegistryCost](src/economics/provider-pricing.ts) keeps a zero registry write rate at zero, whereas policy 1.0.0 used the input rate.

**Example** (`tests/unit/forecast.test.ts`). Rates per million tokens are Gemini 1.50 input / 0.15 cache read / 9.00 output and Groq 0.17 / 0.09 / 0.36. The prefix is 100,000 tokens, with 100 new input and 100 output tokens and a Gemini TTL of 10 ms.

| Since last call | Stay on Gemini | Switch to Groq | Result |
|---|---|---|---|
| 9 ms (warm) | 100,000×0.15 + 100×1.50 + 100×9.00 = **$0.016050** | 100,100×0.17 + 100×0.36 = **$0.017053** | Stay |
| 10 ms (cold) | 100,100×1.50 + 100×9.00 = **$0.151050** | **$0.017053** | Switch; saves $0.133997 |

An optional switch needs savings above 0. A mandatory escalation or an admitted latency fallback overrides that, within policy and budget. `scripts/switch-evidence.py` reconciles tuning call 5: the forecast was $0.00043082 too high, of which $0.0003489 came from volume and $0.00008192 from the cache.

## What a switch preserves and loses

- **Preserved:** Pi keeps the session ID, system prompt, ordered transcript (with tool calls and results), tool schemas, spend and protected-path history.
- **Changed in the next request to a different model** (Pi `transformMessages`, `pi-ai/dist/api/transform-messages.js:87-125`): the other model's thinking blocks are dropped, `thoughtSignature` and text signatures are stripped, and tool-call IDs are normalized and remapped.
- **Lost:** the router's warm-prefix assumption (`invalidatePrefix`, and `observedCache` is cleared on `model_select`), plus the provider cache. The wire format also changes.

**Checks.** `logicalSnapshot` fingerprints session ID, system prompt, messages and tool schemas before and after a switch ([src/context/integrity.ts](src/context/integrity.ts)), logs `switch_context`, and blocks the turn on any difference. `pi-runtime.test.ts` "preserves logical context and executes a tool after a live %s" switches both ways in a real Pi session and asserts equal snapshots, the new model and effort on the *next* request, history, schema and paired call/result IDs in both provider bodies, and a successful tool call. Real-provider caching and thinking are untested.

## Compaction and sub-tasks

Compaction is a cache reset: the prefix is cleared, spend and protected paths are kept, and summary cost is counted once. Pi's summarizer skips `before_provider_request`, so pacing and the deadline don't apply; recovery mode vetoes it. A sub-task child starts only after acknowledging the handoff and gets the spec once. On resume or fork, [restoreBranch](src/context/session-history.ts) rebuilds the branch's state, cold.

## No request rewriting

Outside sub-tasks the router never edits Pi's request: it logs `mutation: "none"` and its hook returns nothing. The recovery pool's no-fallback, zero-price OpenRouter routing is set in Pi's `models.json` (`modelOverrides.compat.openRouterRouting`, generated by `recoveryModelsJson`). The router only verifies it (`openRouterRoutingSatisfies`) and blocks, never repairs, a missing or altered value. Recovery runs at `972da4f`/`dc37616` still added the fields in the hook ([KNOWN_GAPS.md](KNOWN_GAPS.md)).
