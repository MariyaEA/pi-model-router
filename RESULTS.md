# Benchmark results

Original frozen evaluation. Costs are harness-reported estimates, not independently verified invoices. Missing metrics are N/A.

| Configuration | Completed | Passed | Failed | Reported cost (USD) | Cost/pass | Cache hit | Median call ms | Switches |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 5/5 | 0 | 5 | 0.186185 | N/A | 0.676702 | 3039 | 0 |
| B | 5/5 | 0 | 5 | 0.00866458 | N/A | 0.0655557 | 842 | N/A |
| Best | 5/5 | 0 | 5 | 0 | N/A | N/A | 1452 | 0 |

## Per-task results

| Config | Task | Reward | Input | Cache read | Cache write | Output | Input USD | Cache read USD | Cache write USD | Output USD | Seconds | Provider failures |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | nesquena__hermes-webui-330_interface | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 29.8242 | 1 |
| A | pyinfra-dev__pyinfra-1679_interface | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 32.0052 | 1 |
| A | copier-org__copier-2646 | 0 | 80050 | 167554 | 0 | 4553 | 0.120075 | 0.0251331 | 0 | 0.040977 | 359.074 | 1 |
| A | olofk__fusesoc-776_interface | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 37.4449 | 1 |
| A | sigma67__ytmusicapi-909_interface | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 33.6446 | 1 |
| B | nesquena__hermes-webui-330_interface | 0 | 21461 | 2304 | 0 | 271 | 0.00364837 | 0.00020736 | 0 | 9.756e-05 | 475.289 | 1 |
| B | pyinfra-dev__pyinfra-1679_interface | 0 | 827 | 1024 | 0 | 251 | 0.00014059 | 9.216e-05 | 0 | 9.036e-05 | 3017.06 | 0 |
| B | copier-org__copier-2646 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 43.6289 | 1 |
| B | olofk__fusesoc-776_interface | 0 | 9753 | 0 | 0 | 149 | 0.00165801 | 0 | 0 | 5.364e-05 | 222.386 | 1 |
| B | sigma67__ytmusicapi-909_interface | 0 | 15397 | 0 | 0 | 164 | 0.00261749 | 0 | 0 | 5.904e-05 | 279.564 | 1 |
| Best | nesquena__hermes-webui-330_interface | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 20.4143 | 1 |
| Best | pyinfra-dev__pyinfra-1679_interface | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 20.5615 | 1 |
| Best | copier-org__copier-2646 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 45.3697 | 1 |
| Best | olofk__fusesoc-776_interface | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 27.846 | 1 |
| Best | sigma67__ytmusicapi-909_interface | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 20.5645 | 1 |

## Limitations

- Prediction outcomes require manual causal review of traces; no Brier score is assigned automatically.
- Compare Best and A per task only when both outcomes are available.
- Latency summarizes available usage events; failed calls may not be represented.

## Final interpretation

All 15 trials recorded zero rewards, including the B trial with an agent timeout. Best was worse than A on zero of five paired tasks; all five pairs tied at zero. This is not evidence of quality preservation. Harbor job runtimes were A 8m 12s, B 1h 7m 18s, Best 2m 14s. B had one AgentTimeoutError and a missing receipt. Best made five stay decisions, zero switches, and recorded five first-call provider failures. A recorded five provider failure events and B four. Zero reported cost in Best reflects zero recorded usage, not successful savings.

## Additional metrics derived from the original frozen run

These are recomputed from the frozen reward files, trial timestamps and traces associated with implementation commit `000e4fe5d8db9a78ec4ca31dc03d1608aba4758c`.

| Arm | Pass rate | Input / cache read / cache write / output | Cache denominator | Median / p95 ms (samples) | Observed pacing ms | Sum of trial seconds | Traces / receipts |
|---|---:|---|---:|---|---:|---:|---|
| A | 0/5 | 80,050 / 167,554 / 0 / 4,553 | 247,604 | 3,039 / 15,382 (27) | 184,314 | 491.993 | 5/5 / 5/5 |
| B | 0/5 | 47,438 / 3,328 / 0 / 835 | 50,766 | 842 / 1,559 (19) | 896,823 | 4,037.932 | 5/5 / 4/5 |
| Best | 0/5 | 0 / 0 / 0 / 0 | 0 | 1,452 / 1,921 (5) | 0 | 134.756 | 5/5 / 5/5 |

p95 uses nearest rank. Latency uses recorded assistant events, including errors, and excludes recorded pacing. A present trace with no wait events reports zero recorded pacing. A missing trace leaves pacing unavailable. B token and cost figures are observed subtotals because the pyinfra trial timed out with no final receipt. The cache denominator is uncached input plus cache-read and cache-write tokens. Best’s zero denominator leaves its cache-hit rate undefined. Best has zero successes and a zero recorded cost after five first-call errors. No arm has a defined cost per pass. All five Best/A reward pairs tie at zero, so there is no observed pair in which Best scores lower. Quality preservation, comparative time to solve, and savings per pass remain undefined or unestablished.

Recorded model usage events are 27 Gemini for A, 19 Groq for B, and five Gemini errors for Best. The router traces do not establish effective thinking effort for these runs. The frozen Best registry rates per million tokens were Gemini input/read/write-estimator/output **1.50 / 0.15 / 1.50 / 9.00**, and Groq **0.17 / 0.09 / 0.17 / 0.36**. These are estimate inputs, including the historical write fallback, and have no invoice provenance. Observed cost components are in the per-task table above.

### Five Best decisions

All five recommendations were rules-engine stays on Gemini, with medium recommended effort, no policy overrides, no positive switch estimate, session spend zero at decision time, and first-call provider errors. No tool step or switch followed. The original trace format has no deadline/readiness fields.

| Task | Projected USD | Outcome |
|---|---:|---|
| nesquena__hermes-webui-330_interface | 0.0106215 | Error, zero reported usage, reward 0 |
| pyinfra-dev__pyinfra-1679_interface | 0.009843 | Error, zero reported usage, reward 0 |
| copier-org__copier-2646 | 0.009843 | Error, zero reported usage, reward 0 |
| olofk__fusesoc-776_interface | 0.009843 | Error, zero reported usage, reward 0 |
| sigma67__ytmusicapi-909_interface | 0.009843 | Error, zero reported usage, reward 0 |

## Recompute from raw evidence

Run `python3 -B scripts/audit-results.py --summary` from the repository root. Omit `--summary` for per-task metrics, registry snapshots, coverage and joined decision evidence. A payload-hook record is a handoff observation. It does not confirm network dispatch. Null indicates missing or undefined data. Original traces and historical derived joins remain under `traces/`.

For a later authorized run, use `--jobs PATH` with that run’s separate A/B/Best Harbor job directory. The resulting report labels external provenance. Use `--allow-partial` for explicit partial analysis. Duplicate or unknown trial IDs are rejected.
