# Failure register

Every failure seen in this week's runs is listed here and matched to a [PREDICTIONS.md](PREDICTIONS.md) scenario where the mechanism really is the same:

- **P1:** the engine lowers a call below the payments/auth floor.
- **P2:** cross-provider usage decoding reads cached tokens as 0.
- **P3:** a wrong or stale price or cache-lifetime table makes estimates drift from reported usage.

"Unmatched" means no scenario's mechanism fits. It is not a hidden match.

## Tuning and smoke failures

| Failure | Observation | Scenario | Response / limitation |
|---|---|---|---|
| F01 Cross-provider tool format | A smoke run produced malformed tool names after a switch (`evidence/smoke/cross-provider-failure.jsonl`). | Unmatched: a tool-format issue after a switch, not P1–P3. The cause was never established. | Preserved. The context-integrity check and paired tool-ID tests were added later. |
| F02 Cache-lifetime estimate drift | On tuning call 5 (Groq, after a switch), the forecast was $0.00057097 and Pi reported $0.00014015. The zero-TTL cache-lifetime assumption priced 1,024 observed cache reads as cold, which accounts for $0.00008192 of the drift (`evidence/harbor-smoke/successful-switch.jsonl:17-26`). | **P3**: same mechanism, a wrong cache-lifetime entry, seen in the trace. | `scripts/switch-evidence.py` reconciles the drift. About 81% of it is output volume, which is not P3. Estimates are treated as uncertain. |
| F03 Provider quotas | Gemini RPM and Groq TPM errors in smoke runs. | Unmatched: a provider limit, not a plugin mechanism. | Pacing was added before the freeze. Whether it works is not established. |
| F04 Environment preparation | A Docker registry DNS timeout and interrupted token responses stopped the first held-out attempt before any task started (`artifacts/heldout-previous-20261212-110453`, local and gitignored). | Unmatched: environment, not plugin. | It was not a completed benchmark. Images were pre-pulled before the official run. |

## Official evaluation failures

| ID | Observation | Scenario | Interpretation |
|---|---|---|---|
| F05 | A: five provider failure events. Best: five first-call provider failure events. | Unmatched: provider errors. | Best never reached a second decision. The error events alone don't identify the HTTP causes. |
| F06 | B: four provider failure events and one AgentTimeoutError (pyinfra). | Unmatched. | The timed-out trial has no final receipt, so its missing switch count must not be read as zero. |
| F07 | All 15 verifier rewards are zero. | Unmatched: an outcome, not a mechanism. | No task succeeded, so there are no demonstrated savings that preserve quality. |
| F08 | Best estimated its first calls at $0.009843–$0.0106215 but reported zero usage after errors. | **Not P3.** The gap comes from failed requests, not a wrong price or cache-lifetime table. | Failed requests are not valid calibration samples. |

Evidence: RESULTS.md, runs/, traces/. The original smoke quota failures are distinct from these held-out observations. The exact cause of each provider failure requires the corresponding provider error log.

## Prediction adjudication

| Scenario | P | Matching entry | Operational outcome (primary) | Evidence-coverage outcome |
|---|---:|---|---:|---|
| P1 Pinned by nobody | 0.08 | none; no trace touched a protected path | 0 | unresolved |
| P2 The cheap tier got expensive | 0.35 | none; every adapter recorded positive cache reads | 0 | unresolved |
| P3 Savings that did not bill | 0.55 | F02 | 1 | 1 |

- **Operational reading (primary):** full-set Brier **0.1104667**. If P3 is read narrowly (it needs a stale tariff or a switch on the affected call), it becomes **0.1438**.
- **Evidence-coverage reading:** a resolved-subset Brier of 0.2025 on 1 of 3 predictions, with full-set bounds 0.1104667–0.4904667.
- **What 0 means:** "no documented matching event". It is not proof that the mechanism never occurred.
- **Recovery runs:** they happened this week and were examined. They add no matching entry.

Details are in [PREDICTION_REVIEW.md](PREDICTION_REVIEW.md).

## Recovery run failures (supplementary, not official results)

These failures come from later code on the recovery pool, during this week. They are separate from F01–F08 and don't change the frozen results. None of them matches P1–P3.

| ID | Observation | Evidence | Interpretation |
|---|---|---|---|
| R01 | The GLM-5.3-Flash B smoke (`smoke-20261212-03`) ended with reward 0 after an `AgentTimeoutError` (300 s), following one NVIDIA connection error (`UND_ERR_SOCKET`). | [evidence/recovery-glm-smoke-20261212-03/](evidence/recovery-glm-smoke-20261212-03/SOURCE.md) | Led to replacing GLM with Nemotron Lightning. Provider transport, not a plugin mechanism. |
| R02 | **Confirmed OpenRouter quota exhaustion.** In `diagnostic-20261212-01` arm A, 20 provider failures (4 per trial: attempt plus 3 Pi retries). Each trial’s final error is HTTP 429 “Rate limit exceeded: free-models-per-day”, `X-RateLimit-Limit: 50`, `X-RateLimit-Remaining: 0`, `limit_source: openrouter_free_tier_daily`. Copier failed after 27 successful calls; the other four trials failed on their first call. | `evidence/recovery-lightning-diagnostic/A/*/provider-error.jsonl` and `router-trace.jsonl` | A free-tier daily request quota, not a router or model defect. OpenRouter's own accounting is not visible: the router traces can't establish which requests counted toward the limit of 50 (see [READINESS.md](READINESS.md#openrouter-quota)). |
| R03 | The arm checker stopped the diagnostic after A on the copier `provider_failure`; B and Best did not run. | `scripts/check-harbor-arm.py` rerun on the preserved artifacts | Intended fail-closed behaviour. B and Best have no outcome and must not be scored. |
| R04 | Harbor recorded zero exceptions and `cost_usd: null` for the failed diagnostic trials. | `evidence/recovery-lightning-diagnostic/A/job-result.json` | Harbor’s own statistics do not reveal provider failures; the router traces and Pi error logs do. |
| R05 | The original-pool A smoke (`smoke-20261212-02`, Gemini) scored reward 0. Its only call returned HTTP 429 `RESOURCE_EXHAUSTED`: the free-tier daily limit of 20 requests per model. | [evidence/original-pool-smoke-20261212-02/](evidence/original-pool-smoke-20261212-02/SOURCE.md) | Provider quota. The original pool could not be re-exercised that day. Not a plugin mechanism. |
