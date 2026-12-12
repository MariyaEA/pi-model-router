# Failure register

| Failure | Observation | Response / limitation |
|---|---|---|
| F01 Cross-provider tool format | A smoke run produced malformed tool names after switching. | Preserved failure evidence; exact causal mechanism not established. |
| F02 Cold-start estimation | Estimated and reported usage differed. | Treat estimates as uncertain; compare actual token usage. |
| F03 Provider quotas | Gemini RPM and Groq TPM errors occurred in smoke runs. | Added provider pacing before freeze; effectiveness not yet established. |
| F04 Environment preparation | Docker registry DNS timeout and interrupted token responses prevented official task startup. | Preserved under `artifacts/heldout-previous-20261212-110453` as an unsuccessful environment-level attempt. It was not a completed benchmark. Official images were pre-pulled before restarting. |

Evidence locations: `evidence/smoke/`, `evidence/harbor-smoke/`, `evidence/preflight/`, and archived attempts under `artifacts/`. Inspect actual official trial exceptions and verifier outcomes before adding further entries. A zero reward alone does not identify the cause.

## Official evaluation failures

| ID | Observation | Interpretation |
|---|---|---|
| F05 | A: five provider failure events; Best: five first-call provider failure events | Best never reached a second decision. Provider error events alone do not identify exact HTTP causes. |
| F06 | B: four provider failure events and one AgentTimeoutError (pyinfra) | The timeout trial lacks a final receipt. Do not infer its missing switch count as zero. |
| F07 | All 15 verifier rewards are zero | No successful task; no demonstrated quality-preserving savings. |
| F08 | Best estimated initial calls at $0.009843–$0.0106215 but reported zero usage after errors | Failed requests are not valid calibration samples for successful-call pricing. |

Evidence: RESULTS.md, runs/, traces/. The original smoke quota failures are distinct from these held-out observations. The exact cause of each provider failure requires the corresponding provider error log.

## Prediction adjudication

P1 remains unresolved after an independent scan of 92 preserved traces found no protected-path exposure. P2 remains unresolved. Positive normalized Gemini and Groq cache reads and correct Groq pyinfra input-cost arithmetic weigh against the predicted zeroing mechanism in the observed cases. Complete raw-to-normalized coverage for the original window is unavailable.

P3 is recorded as 1 under the effective cache-lifetime interpretation. Historical call 5 stayed on Groq. Its deliberate global zero-TTL default classified 1,024 observed cache-read tokens as cold, explaining $0.00008192 of the $0.00043082 conservative forecast error. Volume accounts for about 81% of the error. The observed tariffs reconcile, and the trace establishes neither an invoice discrepancy nor realized savings. Under the narrower tariff-or-switch interpretation P3 remains unresolved.

See [PREDICTION_REVIEW.md](PREDICTION_REVIEW.md) for the revision and sensitivity analysis. The primary adjudication has 1/3 coverage and a resolved-subset Brier of 0.2025. Full-set scores remain undefined.
