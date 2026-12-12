# Benchmark results

Original frozen held-out evaluation only: implementation `000e4fe5d8db9a78ec4ca31dc03d1608aba4758c`, **routing policy 1.0.0**, Pi 1.8.0, Harbor 0.28.0. The current code runs policy 2.4.0 and has **not** been evaluated on these tasks ([POLICY.md](POLICY.md#version-history)). Costs are Pi registry-derived usage costs, not invoices. Missing or undefined metrics are N/A. Recovery smoke and diagnostic runs use a different model pool and later code; they are reported only in [RECOVERY.md](RECOVERY.md) and are excluded from every table here.

Dataset: SWE-rebench leaderboard on Harbor (`swe-rebench/swe-rebench-leaderboard`). Held-out tasks, as listed in [HELDOUT.md](HELDOUT.md) and [benchmarks/heldout.json](benchmarks/heldout.json): `nesquena__hermes-webui-330_interface`, `pyinfra-dev__pyinfra-1679_interface`, `copier-org__copier-2646`, `olofk__fusesoc-776_interface`, `sigma67__ytmusicapi-909_interface`. Arms: A pinned `google/gemini-3.5-flash`, B pinned `groq/openai/gpt-oss-20b`, Best routed starting on Gemini with the rules engine.

## Primary results table

Arms: **A** pinned `google/gemini-3.5-flash`, **B** pinned `groq/openai/gpt-oss-20b`, **Best** routed with the rules engine and starting on Gemini. The frozen runs set no effort: the Harbor agent kwargs held only `version: 1.8.0`, so Pi's default thinking level applied. That default is `medium` (`DEFAULT_THINKING_LEVEL`, `pi-coding-agent/dist/core/defaults.js:1`). The traces do not record the effective effort.

All 15 trials completed in Harbor (5/5 per arm) with reward 0. Generated from `python3 -B scripts/audit-results.py` over `runs/` and `traces/`.

| Arm | Task | Pass | Cached input USD (tokens) | Uncached input USD (tokens) | Output USD (tokens) | Total USD | Cost / pass | Cache hit | Median LLM call ms (n) | Wall-clock s | Switches |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | `nesquena__hermes-webui-330_interface` | 0/1 | 0 (0) | 0 (0) | 0 (0) | 0 | N/A | N/A | 1152 (1) | 29.8242 | 0 |
| A | `pyinfra-dev__pyinfra-1679_interface` | 0/1 | 0 (0) | 0 (0) | 0 (0) | 0 | N/A | N/A | 1096 (1) | 32.0052 | 0 |
| A | `copier-org__copier-2646` | 0/1 | 0.0251331 (167,554) | 0.120075 (80,050) | 0.040977 (4,553) | 0.1861851 | N/A | 0.676702 | 3494 (23) | 359.074 | 0 |
| A | `olofk__fusesoc-776_interface` | 0/1 | 0 (0) | 0 (0) | 0 (0) | 0 | N/A | N/A | 1660 (1) | 37.4449 | 0 |
| A | `sigma67__ytmusicapi-909_interface` | 0/1 | 0 (0) | 0 (0) | 0 (0) | 0 | N/A | N/A | 2270 (1) | 33.6446 | 0 |
| **A** | **all 5** | **0/5** | **0.0251331** (167,554) | **0.120075** (80,050) | **0.040977** (4,553) | **0.1861851** | **N/A** | **0.676702** | **3039 (27)** | **491.9929** (sum) | **0** |
| B | `nesquena__hermes-webui-330_interface` | 0/1 | 0.00020736 (2,304) | 0.00364837 (21,461) | 0.00009756 (271) | 0.00395329 | N/A | 0.0969493 | 785 (8) | 475.289 | 0 |
| B | `pyinfra-dev__pyinfra-1679_interface` | 0/1 | 0.00009216 (1,024) | 0.00014059 (827) | 0.00009036 (251) | 0.00032311 ᵖ | N/A | 0.553214 | 1084 (1) | 3017.06 | N/A |
| B | `copier-org__copier-2646` | 0/1 | 0 (0) | 0 (0) | 0 (0) | 0 | N/A | N/A | 875 (1) | 43.6289 | 0 |
| B | `olofk__fusesoc-776_interface` | 0/1 | 0 (0) | 0.00165801 (9,753) | 0.00005364 (149) | 0.00171165 | N/A | 0 | 920 (4) | 222.386 | 0 |
| B | `sigma67__ytmusicapi-909_interface` | 0/1 | 0 (0) | 0.00261749 (15,397) | 0.00005904 (164) | 0.00267653 | N/A | 0 | 802 (5) | 279.564 | 0 |
| **B** | **all 5** | **0/5** | **0.00029952** (3,328) | **0.00806446** (47,438) | **0.0003006** (835) | **0.00866458** ᵖ | **N/A** | **0.0655557** | **842 (19)** | **4037.932** (sum) | **N/A** |
| Best | `nesquena__hermes-webui-330_interface` | 0/1 | 0 (0) | 0 (0) | 0 (0) | 0 | N/A | N/A | 1362 (1) | 20.4143 | 0 |
| Best | `pyinfra-dev__pyinfra-1679_interface` | 0/1 | 0 (0) | 0 (0) | 0 (0) | 0 | N/A | N/A | 1642 (1) | 20.5615 | 0 |
| Best | `copier-org__copier-2646` | 0/1 | 0 (0) | 0 (0) | 0 (0) | 0 | N/A | N/A | 1394 (1) | 45.3697 | 0 |
| Best | `olofk__fusesoc-776_interface` | 0/1 | 0 (0) | 0 (0) | 0 (0) | 0 | N/A | N/A | 1452 (1) | 27.846 | 0 |
| Best | `sigma67__ytmusicapi-909_interface` | 0/1 | 0 (0) | 0 (0) | 0 (0) | 0 | N/A | N/A | 1921 (1) | 20.5645 | 0 |
| **Best** | **all 5** | **0/5** | **0** (0) | **0** (0) | **0** (0) | **0** | **N/A** | **N/A** | **1452 (5)** | **134.7561** (sum) | **0** |

**How to read the table:**

- **Costs** are Pi registry-priced usage at the rates listed below. They are not invoices.
- **Cache writes** were 0 tokens and /bin/zsh in every row, so that column is omitted.
- **Cost / pass** is undefined (N/A) everywhere, because no arm passed a task. It is not zero.
- **ᵖ marks a partial observation.** B's pyinfra trial hit `AgentTimeoutError` with no final receipt. Its usage and B's totals are the observed usage events only, and its switch count is unknown. "N/A" means missing or undefined, never zero.
- **Cache hit** = cache reads ÷ (uncached input + cache reads + cache writes). It is N/A where that total is 0.
- **Median LLM call** counts recorded assistant usage events, errors included, and excludes router pacing. An attempt with no recorded event is not counted.
- **Wall-clock** is Harbor trial start to finish. Each arm's total row gives the sum.
- **Provider failures** (A/B/Best): 5/4/5. Agent timeouts: 0/1/0. Receipts: 5/5, 4/5 and 5/5.

## Limitations

- Cost per pass is undefined in every arm: each arm has zero passes, so cost divided by passes has no value. It is not zero.
- B’s switch count is N/A because the pyinfra trial timed out without a final receipt (4/5 receipts). B cost and tokens are observed subtotals from the recorded usage events.
- Latency samples are recorded assistant usage events, including error responses: 27 for A, 19 for B and 5 for Best. An attempt with no recorded assistant event, such as work interrupted by B’s timeout, is not represented.
- Best versus A is compared per task only where both rewards exist. All five pairs exist and all tie at zero.
- Prediction adjudication is not part of this file. See [PREDICTION_REVIEW.md](PREDICTION_REVIEW.md); its scores come from `scripts/score-predictions.py`.

## Where Best did worse than A

**On reward, Best did worse on none of the five tasks:** every pair tied at 0. It was worse than A on other dimensions:

| Dimension | A | Best | Where Best did worse |
|---|---|---|---|
| Successful LLM calls | 22 (all on copier) | 0 | copier: A worked through 22 tool-using calls; Best failed on its first call |
| Tool steps executed | 22 | 0 | copier |
| Cache reuse | hit rate 0.676702 | undefined (no input recorded) | no cache evidence at all |

Best had lower reported cost ($0 vs $0.1861851), median call latency (1,452 ms vs 3,039 ms) and wall-clock time on every task. All three only reflect that every Best run ended on its first provider error. They are not gains from routing.

Best's one decision per task was to stay on the same Gemini model A used, so the gap on copier was not caused by a routing choice. The traces record an error on the provider's side, not its HTTP cause.

## Final interpretation

All 15 trials recorded zero rewards, including the B trial with an agent timeout. This is not evidence of quality preservation. Harbor job runtimes were A 8m 12s, B 1h 7m 18s, Best 2m 14s. B had one AgentTimeoutError and a missing receipt. Best made five stay decisions, zero switches, and recorded five first-call provider failures. A recorded five provider failure events and B four. Zero reported cost in Best reflects zero recorded usage, not successful savings.

## Additional metrics derived from the original frozen run

These are recomputed from the frozen reward files, trial timestamps and traces associated with implementation commit `000e4fe5d8db9a78ec4ca31dc03d1608aba4758c`.

| Arm | Pass rate | Input / cache read / cache write / output | Cache denominator | Median / p95 ms (samples) | Observed pacing ms | Sum of trial seconds | Traces / receipts |
|---|---:|---|---:|---|---:|---:|---|
| A | 0/5 | 80,050 / 167,554 / 0 / 4,553 | 247,604 | 3,039 / 15,382 (27) | 184,314 | 491.993 | 5/5 / 5/5 |
| B | 0/5 | 47,438 / 3,328 / 0 / 835 | 50,766 | 842 / 1,559 (19) | 896,823 | 4,037.932 | 5/5 / 4/5 |
| Best | 0/5 | 0 / 0 / 0 / 0 | 0 | 1,452 / 1,921 (5) | 0 | 134.756 | 5/5 / 5/5 |

p95 uses nearest rank. Latency uses recorded assistant events, including errors, and excludes recorded pacing. A present trace with no wait events reports zero recorded pacing. A missing trace leaves pacing unavailable. B token and cost figures are observed subtotals because the pyinfra trial timed out with no final receipt. The cache denominator is uncached input plus cache-read and cache-write tokens. Best’s zero denominator leaves its cache-hit rate undefined. Best has zero successes and a zero recorded cost after five first-call errors. No arm has a defined cost per pass. All five Best/A reward pairs tie at zero, so there is no observed pair in which Best scores lower. Quality preservation, comparative time to solve, and savings per pass remain undefined or unestablished.

Recorded model usage events are 27 Gemini for A, 19 Groq for B, and five Gemini errors for Best. The router traces do not establish effective thinking effort for these runs. The frozen Best registry rates per million tokens were Gemini input/read/write-estimator/output **1.50 / 0.15 / 1.50 / 9.00**, and Groq **0.17 / 0.09 / 0.17 / 0.36**. These are estimate inputs, including the historical write fallback, and have no invoice provenance. Observed cost components by arm (input / cache read / cache write / output, USD): A 0.120075 / 0.0251331 / 0 / 0.040977 = 0.1861851; B 0.00806446 / 0.00029952 / 0 / 0.0003006 = 0.00866458 (observed subtotal); Best 0 / 0 / 0 / 0. Per-task components are in the primary table.

### Five Best decisions

Each record is in `traces/decisions/<task>.jsonl`, and the raw events are in `traces/Best/<task>.jsonl`.

All five decisions are alike:

- **Model:** Gemini 3.5 Flash, at `medium` effort.
- **Why:** the rules engine (policy 1.0.0) saw 0 tool or test failures and 0 successful steps. That met neither the step-up nor the step-down threshold, so it proposed staying ("Insufficient evidence to change model"). No policy rule fired, and spend was $0.
- **What happened:** every call ended in a provider error, with zero reported usage and reward 0.

| Task | Input tokens | Stay on Gemini (logged estimate) | Switch to Groq (estimate, same inputs) |
|---|---:|---:|---:|
| nesquena__hermes-webui-330_interface | 1,081 | 1,081×1.50 + 1,000×9.00 = $0.0106215 | 1,081×0.17 + 1,000×0.36 = $0.00054377 |
| pyinfra-dev__pyinfra-1679_interface | 562 | $0.009843 | $0.00045554 |
| copier-org__copier-2646 | 562 | $0.009843 | $0.00045554 |
| olofk__fusesoc-776_interface | 562 | $0.009843 | $0.00045554 |
| sigma67__ytmusicapi-909_interface | 562 | $0.009843 | $0.00045554 |

Rates are per million tokens. Output uses the 1,000-token default forecast, because no outputs had been observed yet.

**The Groq column is a counterfactual, not a measurement.**

- The frozen 1.0.0 trace never priced a switch, because its candidate was the current model. That is why the logged switch estimate equals the stay estimate.
- The Groq figures come from the offline replay under policy 2.4.0 ([evidence/replay/frozen-best-decisions-policy-2.4.0.jsonl](evidence/replay/frozen-best-decisions-policy-2.4.0.jsonl), `npx vitest run tests/replay`).
- In that replay both engines still stay. The step-down rule needs 3 successful steps, so the cheaper switch is not allowed this early.
- The replay assumes both providers were ready. The original trace format has no deadline or readiness fields.

## Recompute from raw evidence

Run `python3 -B scripts/audit-results.py --summary` from the repository root. Omit `--summary` for per-task metrics, registry snapshots, coverage and joined decision evidence. A payload-hook record is a handoff observation. It does not confirm network dispatch. Null indicates missing or undefined data. Original traces and historical derived joins remain under `traces/`.

For a later authorized run, use `--jobs PATH` with that run’s separate A/B/Best Harbor job directory. The resulting report labels external provenance. Use `--allow-partial` for explicit partial analysis. Duplicate or unknown trial IDs are rejected.
