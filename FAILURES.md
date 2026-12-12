# Failure register

| Failure | Observation | Response / limitation |
|---|---|---|
| F01 Cross-provider tool format | A smoke run produced malformed tool names after switching. | Preserved failure evidence; exact causal mechanism not established. |
| F02 Cold-start estimation | Estimated and reported usage differed. | Treat estimates as uncertain; compare actual token usage. |
| F03 Provider quotas | Gemini RPM and Groq TPM errors occurred in smoke runs. | Added provider pacing before freeze; effectiveness not yet established. |
| F04 Environment preparation | Docker registry DNS timeout and interrupted token responses prevented official task startup. | Preserved failed attempts; pre-pulled official images before restarting. |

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
| Prediction | Probability | Observed-event label (conditional) | Evidence and limitation |
|---|---:|---:|---|
| P1 | 0.08 | 0 | No floor breach observed; successful-switch call 4 had no protected paths; insufficient exposure. |
| P2 | 0.35 | 0 | Successful-switch call 5 reports 1024 cached tokens; cross-provider-failure calls 4–5 report error usage, not proven decoding errors. |
| P3 | 0.55 | 0 | F02/F08 and successful-switch call 5 show estimation drift and cold-cache mismatch, but the exact predicted causal mechanism is not established. |
Conditional Brier = (0.08² + 0.35² + 0.55²)/3 = 0.1438. Labels denote no confirmed occurrence, not proven absence. If P3 is counted as occurring, the score is 0.1104667. Definitive causal Brier remains unavailable. See PREDICTION_REVIEW.md for details; the original probabilities are unchanged.
