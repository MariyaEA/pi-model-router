# Routed Pi harness: design

Pi 1.8.0, Harbor 0.28.0 (`benchmarks.harbor_adapter:RoutedPi`), one extension ([extensions/router.ts](extensions/router.ts)). Frozen results: `000e4fe`, policy 1.0.0; this page: policy 2.6.0.

## Engines and routing levels

Both engines implement `DecisionEngine.recommend(signals) → {model, effort, confidence, reason}` ([src/types.ts](src/types.ts)) and call no LLM: [RulesEngine](src/engines/rules-engine.ts) (up after 2 consecutive failures, down after 3 successes) and [AdaptiveEngine](src/engines/adaptive-engine.ts) (up at risk ≥ 4, down at risk 0 after 3 successes). [RoutingCoordinator.decide](src/routing/coordinator.ts) then applies `enforcePolicy`, switch economics, provider readiness and the budget.

| Level | Context received | Cost |
|---|---|---|
| Same-session switch (`pi.setModel`), effective at the next LLM call | Pi's full transcript, unedited | The new model reads the whole prefix cold |
| Fresh sub-task (`/route-subtask` → `newSession`) | Only the written spec (`buildSubtaskPrompt`) | A short cold prefix; spend and protected paths inherited |

## Switch cost

[estimateSwitch](src/economics/estimator.ts) prices each side as cache reads + cache writes + uncached input + output, booking every token once (tested). A stay is warm only if session, model and prefix match the last successful call, it reported a cache read, and less than the TTL has passed; a switch is always priced cold. No provider guarantees retention (Groq: 2 h after last use; Gemini: best-effort ≤ 24 h; [sources](evidence/provider-documentation-2026-12-12.md)), so the default TTL is 0; warm cases need an explicit `ROUTER_*_CACHE_TTL_MS`. Output is the p75 of the model's last 8 outputs, else 1,000 ([forecastOutput](src/economics/forecast.ts)).

**Write tariff:** both registry write rates are a **known 0**, so a cold prefix is priced as uncached input; a **missing** rate falls back to the input rate, traced as missing ([fromRegistryCost](src/economics/provider-pricing.ts)). Policy 1.0.0 used the input rate for the zero and booked cold prefixes as writes: same totals.

Each fully priced decision records `decision.alternative` (`alternativeFor`): the other model priced on the same inputs, with `policyEligible`, `dispatchEligible` and `switchPermitted`. Policy can override savings. P04 rechecks revised input or an invalid cache discount before dispatch.

**Tuning call 4, a real switch** ([trace](evidence/harbor-smoke/successful-switch.jsonl), not held-out): prefix 1,737, 31 new, TTL 0 (cold), output forecast 1,000. Per million (input / read / write / output): Gemini 1.50 / 0.15 / 1.50 / 9.00, Groq 0.17 / 0.09 / 0.17 / 0.36.

| | Estimate | Reported by Groq | Error |
|---|---|---|---|
| Stay on Gemini | 1,737×1.50 + 31×1.50 + 1,000×9.00 = $0.011652 | — | — |
| Switch to Groq (chosen) | 1,768×0.17 + 1,000×0.36 = $0.00066056 | 1,204 in, 29 out = $0.00021512 | −$0.00044544: input −$0.00009588, output −$0.00034956, cache 0 |

Output is 78% of the error; about 330 of the 564 missing input tokens match the Gemini reasoning Pi drops at a switch. Call 5 (stay): $0.00057097 estimated, $0.00014015 reported; −$0.0003489 volume, −$0.00008192 cache (1,024 tokens read that TTL 0 priced cold; `scripts/switch-evidence.py`). Replaying recorded inputs with p75 = 29, call 5 misses by −$0.00008126, nearly all cache, and call 6 by −$0.00000044 ([offline replay](evidence/replay/tuning-switch-forecast-policy-2.6.0.jsonl)).

**When a switch pays** (warm Gemini stay vs cold Groq switch, same output `o`): 0.15P + 1.5n + 9o > 0.17(P+n) + 0.36o, i.e. **P < 66.5n + 432o**. At P = 60,000, n = 0 the switch costs $0.0012 more input and wins above 138.89 output tokens (**139** whole); with a hypothetical 1.25× Groq write premium, above 434.03 (**435**). With a cold Gemini cache, equal tokens and registry prices, the switch is cheaper, if policy and readiness allow it (`tests/unit/switch-economics.test.ts`).

## What a switch preserves and loses

- **Preserved:** session ID, system prompt, ordered messages with tool calls and results, tool schemas, spend, protected paths; `logicalSnapshot` fingerprints them and a difference blocks the turn.
- **Dropped by Pi** for the new model (`transformMessages`, `pi-ai/dist/api/transform-messages.js:84-130`): the other model's thinking blocks, text signatures and tool-call `thoughtSignature`s; tool-call IDs may be renormalized.
- **Invalidated locally:** the router's warm-prefix assumption. The provider's remote cache is not cleared; the new model cannot read it.

`switch_context.lost` counts these ([switchLoss](src/context/switch-loss.ts)); the next request logs `firstRequestAfterSwitch`. The real-Pi test "records what a Gemini-to-Groq switch drops" shows 3 thinking blocks and 3 signatures dropped, history kept, and the new model on the *next* request ([evidence](evidence/controlled/switch-loss-and-route.jsonl)).

## Compaction and sub-tasks

Compaction is a cache reset: the prefix is cleared, spend and protected paths are kept, and the summary cost is counted once. A sub-task child starts cold, after acknowledging the handoff, with this spec ([parseSubtaskSpec](src/context/integrity.ts)):

| Field | Why it exists / failure prevented | Transferred | Excluded |
|---|---|---|---|
| `objective` (required) | The child has no history; prevents drifting or re-deriving the goal | One task statement | Why the parent chose it |
| `constraints` | Carries learned limits so the child does not retry rejected approaches | Text bullets | Anything unwritten |
| `relevantFiles` | Avoids search turns; also feeds the inherited P02 floor before the first request | Paths only | File contents, tool results |
| `acceptanceCriteria` (required) | A checkable definition of done; prevents early or unverified completion | Text bullets | — |

The handoff also carries spend, the invalid-usage flag and protected paths; the parent transcript, thinking and tool results are excluded. There is no observed-evidence field: error output must go in `constraints`. `subtask_requested` traces counts only ([evidence](evidence/controlled/subtask-handoff.jsonl)). Outside sub-tasks the router never rewrites a request (`mutation: "none"`).
