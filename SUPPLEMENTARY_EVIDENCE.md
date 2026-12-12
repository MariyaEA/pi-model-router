# Supplementary evidence

Controlled tests, historical tuning and provider diagnostics supplement the [held-out claims](CLAIMS.md).

## Current implementation, policy 2.6.0 (tests, controlled evidence and offline replay only, no held-out run)

| # | Claim | Confidence | Evidence | Limit |
|---|---|---|---|---|
| C5 | A same-session switch in either direction keeps the logical context. The next request uses the new model and effort, with correctly paired tool calls and results. | High (controlled) | `tests/integration/pi-runtime.test.ts` "preserves logical context and executes a tool after a live %s" | Uses a real Pi 1.8.0 session with stubbed transport. Real provider behaviour is not shown. |
| C6 | Policy floors apply after either engine, and the engine can't override them. | High (controlled) | `tests/unit/policy.test.ts`; `pi-runtime.test.ts` "enforces the same protected floor with the %s engine" | The floor was never exercised in any live run. |
| C7 | A warm prefix can make staying cheaper than switching. | High for the arithmetic; Low for real use | `tests/unit/forecast.test.ts` | Providers document cache lifetimes but guarantee none (Groq: expiry after 2 hours unused; Gemini: best-effort up to 24 hours; [evidence/provider-documentation-2026-12-12.md](evidence/provider-documentation-2026-12-12.md)). No lifetime was measured, so live forecasts stay cold. |
| C8 | Compaction resets cache assumptions while keeping spend and protected paths. | High (controlled) | `pi-runtime.test.ts` "performs Pi compaction and keeps cold context…" | Pi's summary request bypasses router pacing and the deadline. |
| C8a | In recovery mode, the current code doesn't edit the request. Pi sends the no-fallback, zero-price OpenRouter routing from its model configuration, and the router blocks a request instead of repairing it when that routing is missing or altered. | High (controlled) | `pi-runtime.test.ts` "sends OpenRouter zero-price routing from Pi model configuration without rewriting the request", "fails closed instead of repairing %s OpenRouter routing configuration"; `tests/unit/models.test.ts` | Not run live. The earlier recovery runs, at `dc37616`, did rewrite the request (`recovery_price_guard`). |
| C8b | The 2.6.0 coordinator replay using the five frozen forecast inputs produces five stays on Gemini, with no rule fired and the same stay estimates. | High (replay) | [evidence/replay/frozen-best-decisions-policy-2.6.0.jsonl](evidence/replay/frozen-best-decisions-policy-2.6.0.jsonl); `npx vitest run tests/replay` | An offline counterfactual that assumes the providers were ready. It is not a benchmark result. |
| C8c | Each fully priced decision records the priced alternative model. For the frozen decisions that is Groq at $0.00045554 ($0.00054377 for hermes) against a $0.009843 ($0.0106215) stay, and P03 does not permit it. | High (controlled and replay) | `tests/unit/switch-economics.test.ts`; [evidence/replay/](evidence/replay/frozen-best-decisions-policy-2.6.0.jsonl) | The frozen 1.0.0 traces do not contain this field; their logged "switch" estimate equals the stay. |
| C8d | A same-session Gemini→Groq switch keeps the transcript, system prompt and tool schemas. Pi drops Gemini's thinking blocks and signatures from the next request. | High (controlled) | [evidence/controlled/switch-loss-and-route.jsonl](evidence/controlled/switch-loss-and-route.jsonl); `pi-runtime.test.ts` "records what a Gemini-to-Groq switch drops" | Synthetic provider responses; not observed on a held-out run. |

## Historical tuning evidence

| # | Claim | Confidence | Evidence | Limit |
|---|---|---|---|---|
| C9 | On tuning call 5, the zero-TTL assumption contributed $0.00008192 of a −$0.00043082 forecast error. Volume contributed −$0.0003489. | High (arithmetic) | `python3 -B scripts/switch-evidence.py`; [evidence/harbor-smoke/successful-switch.jsonl](evidence/harbor-smoke/successful-switch.jsonl) | One call, which stayed rather than switched. No invoice was checked. |
| C10 | Predictions: under the committed definition, P1=0, P2=0 and P3=1, for a Brier score of 0.1104667. | Medium | [PREDICTION_REVIEW.md](PREDICTION_REVIEW.md); `python3 -B scripts/score-predictions.py` | A 0 means no event was documented, not proof it didn't happen. Under the evidence-coverage reading P1 and P2 are unresolved: a resolved-subset Brier of 0.2025, with the full-set score undefined. Under a narrow P3 the score is 0.1438. |

## Recovery runs (supplementary, not official results)

| # | Claim | Confidence | Evidence | Limit |
|---|---|---|---|---|
| R1 | The router at dc37616, its adapter and the extracted Pi runtime completed the repository smoke task in all three arms on the recovery pool: rewards 1/1/1 in 37.26 s, 23.06 s and 45.85 s. | High for this one task | [evidence/recovery-lightning-smoke/](evidence/recovery-lightning-smoke/), [RECOVERY.md](RECOVERY.md) | One task outside the held-out set. It says nothing about held-out performance or about the original pool. |
| R2 | With equal zero tariffs, Best kept the current model when the engine proposed a downgrade that saved nothing (calls 4–6). | High | [Best trace](evidence/recovery-lightning-smoke/Best/router-trace.jsonl) | No cross-provider switch occurred. Zero prices can't show savings or a 3× price ratio. |
| R3 | Recovery runs recorded zero reported cost. | Medium | OpenRouter usage reports `totalFromProvider: true` at $0; NVIDIA cost is registry-derived $0; Harbor `cost_usd` is null | Not an invoice. Billing eligibility is unverified. |
| R4 | The recovery diagnostic is incomplete: arm A scored 0/5, and B and Best never ran. | High | [evidence/recovery-lightning-diagnostic/A/](evidence/recovery-lightning-diagnostic/A/): 47 request events, 27 successful responses, 20 OpenRouter 429 `free-models-per-day` rejections | Four trials failed on their first call. Copier failed after 27 successful calls. The 0/5 can't be split between quota and model capability, and B and Best have no score. |
| R5 | The original-pool smoke at 198d3ee ended after a Gemini free-tier 429 on its first call. | High | [evidence/original-pool-smoke-20261212-02/](evidence/original-pool-smoke-20261212-02/SOURCE.md) | Says nothing about the router's behaviour on that pool. |

Recovery runs happened this week. They were examined for the P1–P3 mechanisms, found none, and changed no prediction label.
