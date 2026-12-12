# Rubric evidence audit

This audit maps the submission to two rubric versions. It assigns **no score**: Parrot grades from the repository and an interview.

**Sources:**

- **Final rubric:** "TRP2 Week 1 Final: Codebase Submission and Rubric". It has 8 rows, each scoring 1, 3 or 5.
  - Switch economics 15%, Policy and engines 15%, Context integrity 10%, Results integrity 20%, Failure prediction 10%, Calibrated claims 15%, Explanation 10%, Ownership 5%.
  - It also lists 11 deliverables.
- **Earlier internal six-category audit:** Switch economics 15, Policy and engines 15, Context integrity 10, Results integrity 25, Calibrated claims and predictions 25, Explanation and controls 10.
- **Brief:** "TRP2 Week 1: The Routed Harness".
- **Not in the repository:** the rubric and brief documents themselves.

Neither rubric version is treated as replacing the other. Each requirement below is held to both.

**Status key:**

- **Verified:** the requirement is met, and the evidence is in the repository.
- **Partial:** some of the requirement is met; the rest is missing or weaker.
- **Unresolved:** it can't be met with the evidence available.

## Gates and caps

| Gate (final rubric) | Status | Basis |
|---|---|---|
| A number with no run file or trace behind it scores 0; a fabricated number disqualifies | Addressed | Unpreserved probe timings were removed. Both cited smokes are now preserved under `evidence/`, with traces and rewards byte-identical to the run artifacts. Quota figures are labelled as trace counts. |
| RESULTS.md missing an ID or arm, or reporting another task, scores 1 | Addressed | All 5 IDs × A/B/Best are in one primary table, and recovery results are excluded ([RESULTS.md](RESULTS.md)). |
| An undisclosed gap found by grading caps every row at 3 | Addressed as far as known | [KNOWN_GAPS.md](KNOWN_GAPS.md) separates current limitations from historical ones. It discloses:<br>• policy 1.0.0 vs 2.5.0;<br>• the recovery-routing configuration not yet run live;<br>• earlier recovery traces that rewrote the request;<br>• no held-out switch;<br>• the readings of prediction outcomes;<br>• the fixed task list;<br>• `pi install` not run;<br>• the local page-count render;<br>• OpenRouter quota accounting. |
| Context integrity scores 1 if the plugin rewrites the request outside sub-tasks | Addressed in code, with residual risk | The current code never returns a replacement payload. Recovery routing comes from Pi `models.json` `compat.openRouterRouting` and is only verified. Tests: "sends OpenRouter zero-price routing from Pi model configuration without rewriting the request" and "fails closed instead of repairing…". All 102 frozen held-out context records show `mutation: "none"`. **Residual risk:** the non-official recovery traces at `dc37616` show `recovery_price_guard`. A grader reading those could still apply the cap. They are disclosed as historical. |
| An interview answer contradicting the code or traces takes the lower score | Process risk | The frozen decisions came from policy 1.0.0 code (`git show 000e4fe:…`). Answers must say which version they describe. |

## Deliverables (final rubric)

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | One install command into pinned Pi; one Harbor command on a list of task IDs; Pi/Harbor versions and adapter; fork credit | Verified (install tested offline; Harbor command validated, not run) | [README.md](README.md#setup-and-submission-facts):<br>• `npm ci && node_modules/.bin/pi --extension …` and `pi install <repo> -l` are tested; the install was tested offline with no model calls ([evidence/controlled/pi-install-load.jsonl](evidence/controlled/pi-install-load.jsonl)).<br>• A standalone `harbor run … -i swe-rebench/<id> -i …` command takes any list of task IDs. Its flags were checked against Harbor 0.28.0 `--help` and the runner's arguments; it was not run.<br>• The adapter is `benchmarks.harbor_adapter:RoutedPi`. Nothing is forked. |
| 2 | Policy: models, ceiling, latency, floors, step-up/down/no-switch, version, readable | Verified (readability is a judgement) | [POLICY.md](POLICY.md): plain-language summary, a rule table with what, why and where, the version history. Also [src/policy/config.ts](src/policy/config.ts) and [src/model-pools.json](src/model-pools.json). |
| 3 | DESIGN ≤ 2 pages: engines and interface, levels and context, switch cost, losses, compaction, next-call effect and its test | Verified locally | [DESIGN.md](DESIGN.md) renders to 2 pages on Letter and A4 (`bash scripts/check-design-pages.sh`: pandoc and headless Chrome, 11 pt, 0.75 in margins). The grader's renderer may differ. |
| 4 | HELDOUT.md unchanged | Verified | Byte-identical to `000e4fe` |
| 5 | runs/ for A, B and Best on every ID, with reward, reported usage and the Best receipt | Partial | [runs/](runs/) has all 15. B pyinfra has no receipt because of an agent timeout. |
| 6 | traces/: one JSONL per Best decision with inputs, output, rule, estimates, usage and outcome | Verified | [traces/decisions/](traces/decisions/): 5 records. The applied-rule list is empty because no rule fired. |
| 7 | RESULTS: one table with the brief's figures | Verified | Primary table: pass, cost split (cached / uncached / output), cache hit, median call latency, wall-clock, switches, and cost per pass (N/A) |
| 8 | PREDICTIONS committed before the first held-out run | Verified | Last changed in `33128e4` (2026-12-09 18:41 UTC), before `000e4fe` and the held-out runs. The hash is checked by `score-predictions.py`. |
| 9 | FAILURES: every plugin failure, matched where one fits | Verified | [FAILURES.md](FAILURES.md): F02→P3. All other entries are explicitly unmatched. |
| 10 | CLAIMS with confidence and file; KNOWN_GAPS with every known gap | Verified | [CLAIMS.md](CLAIMS.md) has a confidence column and evidence for each claim; see also [KNOWN_GAPS.md](KNOWN_GAPS.md). |
| 11 | MEMO: one page, to the VP, recommendation first, saved/cost, what an engineer sees, off-switch | Verified | [MEMO.md](MEMO.md), 362 words |

## Scored rows: crosswalk and status

| Final row (weight) | Earlier category (weight) | Requirement | Status | Evidence | What limits it |
|---|---|---|---|---|---|
| Switch economics (15%) | Switch economics (15) | Estimates logged before each decision, following prefix, cache state and prices, for both staying and the real alternative | Fixed in 2.5.0 (code); frozen traces unchanged | Graded 1/5 at `fa03a0e`. Cause: the frozen "switch" estimate re-priced the current model (SE-1). Now `decision.alternative` (`alternativeFor`, `src/routing/coordinator.ts`) prices the other model, e.g. 562 tokens → Groq $0.00045554; `tests/unit/switch-economics.test.ts`; replay | The frozen held-out traces still show switch = stay; the Groq figure for them is a replay counterfactual |
| | | Estimates against reported usage, drift explained | Verified (tuning) | Call 4, the switch: −$0.00044544 = input −$0.00009588 + output −$0.00034956. Call 5: −$0.0003489 volume, −$0.00008192 cache (`scripts/switch-evidence.py`, `test_switch_evidence_reproduces_documented_break_evens`). Offline replay through today's forecaster (`tests/replay/tuning-forecast-replay.test.ts`): call 5 −$0.00008126 (cache −$0.00008192, volume +$0.00000066), call 6 −$0.00000044; call 4 unchanged, because the target model had no output history. The frozen records' switch = stay defect is explained in [traces/README.md](traces/README.md) | No held-out switch; all 5 held-out Best calls errored with no usage, so held-out estimates cannot be checked |
| | | With numbers, when a switch pays | Verified (arithmetic and controlled tests) | DESIGN: P < 66.5n + 432o; at 60,000 tokens the switch pays above 138.89 output tokens (139 whole), or 434.03 (435) with a hypothetical 1.25× write premium; with a cold Gemini cache, equal tokens and registry prices, the switch is cheaper, subject to policy and readiness | Providers document lifetimes but guarantee none ([evidence/provider-documentation-2026-12-12.md](evidence/provider-documentation-2026-12-12.md)), so the default prices stays cold; warm cases use an explicit test TTL |
| Policy and engines (15%) | Policy and engines (15) | Two engines, one interface, swappable without a policy change | Verified | `DecisionEngine` (`src/types.ts`), `createEngine`, `ROUTER_ENGINE` | — |
| | | Floors applied after the engine | Verified | `RoutingCoordinator.decide` → `enforcePolicy`; "enforces the same protected floor with the %s engine" | The floor was never exercised live |
| | | Every POLICY rule matches the code, and vice versa | Verified for 2.5.0 (rules unchanged since 2.4.0) | [POLICY.md](POLICY.md) rule table, version history and the appendix code/test map | The frozen traces came from 1.0.0. The 2.5.0 replay reproduces the same five stays |
| Context integrity (10%) | Context integrity (10) | What a switch loses, by switch point; sub-task spec fields with rationale | Fixed in 2.5.0 docs and traces | Graded 3/5 at `fa03a0e` (feedback: no rationale for spec fields). DESIGN now has a table of the four fields: why each exists, what it transfers and what it excludes, plus inherited state and the missing evidence field | — |
| | | Shown in a trace | Verified (controlled) | `switch_context.lost` and `firstRequestAfterSwitch` in [evidence/controlled/switch-loss-and-route.jsonl](evidence/controlled/switch-loss-and-route.jsonl): 3 thinking blocks and 3 signatures dropped, 0 in the Groq payload. The counts-only `subtask_requested` is in [evidence/controlled/subtask-handoff.jsonl](evidence/controlled/subtask-handoff.jsonl) | Synthetic responses; no held-out switch or sub-task trace |
| | | Compaction treated as a cache reset | Verified (controlled) | "performs Pi compaction and keeps cold context…" | No live compaction |
| | | Request not rewritten outside sub-tasks | Verified (current code and frozen runs) | `before_provider_request` only verifies; frozen runs show `mutation: "none"` | The historical recovery traces at `dc37616` still show the old rewrite (see gates) |
| | | The zero-price routing fails closed on unsafe values | Verified | `openRouterRoutingSatisfies` accepts only the number 0, and a malformed requirement fails. `tests/unit/models.test.ts` covers booleans, whitespace and numeric strings, arrays, objects, bigint, NaN and Infinity. The live Pi tests show a missing, fallback-permitting or nonzero configuration is blocked before transport. | Not run live |
| | | The configuration reaches the directory Pi actually reads | Verified offline | The adapter test runs the generated command under a temporary HOME. Harbor 0.28.0 `pi.py:495-507` isolates the config directory only for custom endpoints or MCP servers, and recovery uses neither. | No live Harbor run since the change |
| Results integrity (20%) | Results integrity (25) | Every figure matches runs, IDs and arms; every required figure present | Fixed | Graded 3/5 at `fa03a0e` ("incomplete required metrics"; also a `/bin/zsh` garble). The table is now generated by `audit-results.py --markdown` and checked with `--check-results`. It adds cost per pass by component (N/A, 0 passes), cache-write cost, all-call and successful-call medians with n, per-task wall-clock mean and median, and switches split into receipt and observed | Prices are registry list prices; paid prices unverified |
| | | Says plainly where Best did worse than A | Verified | RESULTS: Best was worse than A on 0 of 5 pairs, and all 5 tied at 0 | No pass, so no quality comparison |
| | | Missing and partial observations | Verified | ᵖ marks partial data; N/A is kept, never 0 | — |
| | | Cost per pass | Unresolved | 0 passes in every arm, so it's undefined | Needs passing held-out runs |
| | | Where Best did worse than A, beyond reward | Verified | RESULTS "Where Best did worse than A": copier had 22 successful calls and tool steps under A and 0 under Best; Best has no cache evidence | — |
| | | The arm checker can't pass incomplete or contaminated arms | Verified | `scripts/test_check_harbor_arm.py` (11 tests); `test_official_results_exclude_recovery_evidence` | — |
| Failure prediction (10%) | Calibrated claims and predictions (25, shared) | Brier of PREDICTIONS against FAILURES | Verified | 0.1104667 under the committed definition; 0.1438 with narrow P3; the evidence-coverage reading is also reported | A 0 means no documented event, not proof of absence |
| | | Misses explained | Verified | [PREDICTION_REVIEW.md](PREDICTION_REVIEW.md) "Why P1 and P2 did not happen" | P1's floor was never exercised |
| Calibrated claims (15%) | (shared, above) | Every claim at its stated confidence | Verified | CLAIMS confidence column | The C5–C8 and recovery claims go beyond the held-out runs. They are labelled as test-only or supplementary, but a strict grader may still count them. |
| | | Where the weakest claim is weak | Verified | Each claim has a Limit column | — |
| Explanation (10%) | Explanation and controls (10) | Five drawn Best decisions explained: which model ran, why, and what staying versus switching would cost | Verified | RESULTS "Five Best decisions": Gemini; rules engine with no step-up or step-down signal; stay at $0.009843–$0.0106215; Groq counterfactual at $0.00045554–$0.00054377 from the replay | The decisions come from 1.0.0 code. The switch figure is a labelled counterfactual. |
| | | `/route` output and receipts against the code | Fixed in 2.5.0 | Graded 3/5 at `fa03a0e` (pinned-A estimate not explicitly labelled). The receipt now has `pinnedAEstimate.label` = "ESTIMATE — counterfactual, not measured spend or verified savings" and a component-repriced method (equals A's own cost on A runs). `/route` explains the latest five decisions in plain words (`src/explain/route-status.ts`; controlled evidence) | Frozen 1.0.0 receipts keep the unlabelled uncached figure ($0.412383 vs $0.1861851 reported on A copier); RESULTS and POLICY explain it |
| | | Memo recommendation matches the results | Verified | MEMO: keep it experimental and don't adopt | — |
| Ownership (5%) | (none) | Finding with evidence | Verified | [README.md](README.md#ownership-findings): five findings, each with evidence | — |

## Scores received at `fa03a0e` (second submission, 70/100)

Switch economics 1/5, Policy and engines 5/5, Context integrity 3/5, Results integrity 3/5, Calibrated claims 5/5, Explanation 3/5. This audit had marked the switch, results and explanation rows "Verified". It was wrong. The rows above now state the defect each score exposed and what changed. Policy rules, engines, predictions and claim confidences were left unchanged.

## Still unresolved (needs quota, authorization or new runs)

- **A held-out Best run with a successful switch.** Without it, switch estimates can't be checked against reported usage, and there is no held-out switch-point trace.
- **Any held-out pass.** Until one exists, cost per pass and quality preservation stay undefined.
- **Measurements:** a measured cache lifetime (providers document one but guarantee none), paid prices and invoice reconciliation. Groq's published prices match the registry; Gemini 3.5 Flash is not on Google's current pricing page.
- **A live run of the current code.** Policy 2.5.0 has not run live on either pool, including the recovery routing configuration, and the recovery diagnostic is incomplete.

All offline work planned in the earlier audit is done:

- recovery routing moved into Pi configuration;
- the frozen decisions replayed;
- tests added for the arm checker.
