# traces/: how to read the frozen decision records

The raw traces in `A/`, `B/` and `Best/` were written by the **frozen evaluated build** (`000e4fe`, policy **1.0.0**) during the held-out runs and have not been edited. The `decisions/` records were derived from those raw traces in commit `fa6c1cd`. The derived join files `runs/Best/*/decisions.jsonl` gained a `task_outcome` field (task, reward, verifier source) in commit `1b37c63`. The raw Harbor outputs (`result.json`, `metrics.json`, `verifier/reward.txt`) and the raw traces are byte-identical to evidence checkpoint `e696aee`. This note was added later and changes no trace.

- `A/`, `B/`, `Best/`: the raw router traces, one per task, copied from the Harbor artifacts (`--artifact /tmp/router-trace.jsonl`). Each starts with `session_start`, which shows the plugin was loaded in the Harbor run.
- `decisions/`: one record per Best decision, which joins the decision to its usage events and reward. There are five, and each is call 1 of its task.

## The "switch" estimate in the five Best records equals the stay estimate

In all five records, `decision.economics.switch.totalUsd` equals `decision.economics.stay.totalUsd` ($0.009843, or $0.0106215 for hermes). This is a **1.0.0 defect**. The switch side priced the engine's candidate, which was the current model. It did not price the other model. The stay estimate is correct, and it follows from the recorded prefix (0), new input (562 or 1,081 tokens), cold cache (TTL 0) and Gemini prices.

The defect was fixed in policy 2.5.0. Every decision now records `decision.alternative`, which prices the other allowed model on the same inputs. The five decisions were replayed offline under 2.5.0 ([evidence/replay/frozen-best-decisions-policy-2.5.0.jsonl](../evidence/replay/frozen-best-decisions-policy-2.5.0.jsonl)):

| Task | Stay on Gemini | Switch to Groq (replay) | Switch permitted? |
|---|---|---|---|
| copier, fusesoc, pyinfra, ytmusicapi | 562 × $1.50 + 1,000 × $9.00 per M = **$0.009843** | 562 × $0.17 + 1,000 × $0.36 per M = **$0.00045554** | No: P03 needs 3 successful steps |
| hermes | 1,081 × $1.50 + 9,000 = **$0.0106215** | 1,081 × $0.17 + 360 = **$0.00054377** | No: P03 |

The replay is a counterfactual computed offline, not a held-out result. No estimate in this folder can be checked against usage: every Best call ended `stopReason: error` with 0 reported tokens. The only real switch with reported usage is the tuning trace [evidence/harbor-smoke/successful-switch.jsonl](../evidence/harbor-smoke/successful-switch.jsonl), replayed through the current forecaster in [evidence/replay/tuning-switch-forecast-policy-2.5.0.jsonl](../evidence/replay/tuning-switch-forecast-policy-2.5.0.jsonl).

## Receipts in these runs

The Best receipts (the `receipt` event in `Best/*.jsonl`, also in `runs/Best/*/metrics.json`) were written by 1.0.0 code. Their `pinnedAEstimatedCostUsd` field is the uncached scenario, and it has no label object. Policy 2.5.0 receipts add `pinnedAEstimate` labelled "ESTIMATE — counterfactual, not measured spend or verified savings". Every frozen Best call reported 0 tokens, so each pinned-A figure is $0.
