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

All 15 trials completed with zero reward. Best was worse than A on zero of five paired tasks; all five pairs tied at zero. This is not evidence of quality preservation. Harbor job runtimes were A 8m 12s, B 1h 7m 18s, Best 2m 14s. B had one AgentTimeoutError and a missing receipt. Best made five stay decisions, zero switches, and recorded five first-call provider failures. A recorded five provider failure events and B four. Zero reported cost in Best reflects zero recorded usage, not successful savings.

## Prediction outcome review

Original probabilities remain unchanged in PREDICTIONS.md. P1 (0.08): no floor violation observed. P2 (0.35): no provider-field decoding error established. P3 (0.55): estimate limitations observed, but stale pricing/cache-table causation is not established by failed calls. Full tuning-run causal review remains incomplete. If all three are adjudicated nonoccurrences, the conditional Brier score is (0.08² + 0.35² + 0.55²)/3 = 0.1438; this is not a verified final score.

## Recompute from committed evidence
Run `python3 scripts/audit-results.py` from the repository root. It reads only committed official reward files, trial timestamps and raw traces. It recomputes reported cost, pass count, cost/pass, cache ratio, median latency and receipt switch counts. Trial seconds are summed trial durations, not Harbor job elapsed time; job elapsed times are stated above. Null means unavailable or undefined, not zero. Derived decision records with outcome provenance are in `traces/decisions/`; original traces remain unchanged.
