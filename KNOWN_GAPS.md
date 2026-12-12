# Known gaps

Sections 1 and 2 describe the current implementation on this branch. Section 3 keeps the limitations recorded for the frozen evaluated implementation `000e4fe`, and section 4 covers later supplementary runs and tooling. A historical item that has since been fixed is marked, not removed.

## 1. Current implementation limitations

**Runtime control**
- A deadline timeout or policy block calls Pi’s session-wide `abort()`. That ends the active agent run and can end a headless benchmark task.
- Cancellation is cooperative. The 15,000 ms deadline and 5,000 ms response reserve are admission rules, not a hard real-time bound. A provider can respond late, fail, or continue processing after local cancellation.
- Provider pacing history is local to one extension instance. It cannot see other callers, provider quotas or adapter-internal retries. A payload handoff is counted as an attempt even when Pi cannot confirm network dispatch.
- Manual mode (`/route off`) disables routing, deadlines, projected-budget checks and router pacing. Allowlist and protected-path checks remain. Pi has no atomic restore, so a restoration failure after cancellation leaves routed mode active with the run already interrupted.
- Pinned mode (benchmark A/B) keeps the pin guard and passive traces only. It skips protected-tool intervention, budget, deadline and pacing, so A and B differ from Best in more than model choice.

**Policy and accounting**
- **Policy versions.**
  - The frozen results came from policy **1.0.0** (`000e4fe`). The current code runs **2.6.0**. Questions about the five frozen Best decisions are about 1.0.0 behaviour.
  - Those decisions were replayed through the 2.6.0 coordinator on recorded inputs. Both engines still stay, and the coordinator records the Groq alternative at $0.00045554 (hermes $0.00054377), not permitted by P03 ([evidence/replay/](evidence/replay/frozen-best-decisions-policy-2.6.0.jsonl)).
  - The replay is a counterfactual, not a result. It assumes both providers were ready, because the frozen run recorded no readiness.
  - Commits `972da4f` and `dc37616` changed behaviour while still labelled 2.3.0. Version 2.4.0 now covers them ([POLICY.md](POLICY.md#version-history)).
- **Switch economics.**
  - **Cache lifetime is documented but not guaranteed** ([evidence/provider-documentation-2026-12-12.md](evidence/provider-documentation-2026-12-12.md), checked 2026-12-12). Groq documents that cached data "expires after 2 hours without use" but says hits are "not guaranteed". Google documents a "best-effort" implicit-cache TTL "of up to 24 hours" with "no guaranteed retention window". The reviewed Gemini Developer API cache documentation does not establish a minimum for Gemini 3.5 Flash. The router keeps the default TTL at 0, so every stay is priced cold, and no lifetime has been measured. Warm-cache economics are shown only in controlled tests with an explicit TTL assumption. That is why tuning call 5 over-forecast the cache by $0.00008192.
  - Output is forecast as 1,000 tokens until a model has outputs. In tuning call 4 that caused 78% of a −$0.00044544 error. A model with no outputs yet, including the target of a first switch, still gets this default. In the offline tuning replay the current forecaster leaves calls 5 and 6 at −$0.00008126 (cache −$0.00008192, volume +$0.00000066) and −$0.00000044, but over-forecasts Gemini calls 2–3 by about 48%, because the p75 includes the 329-token first answer ([evidence/replay/tuning-switch-forecast-policy-2.6.0.jsonl](evidence/replay/tuning-switch-forecast-policy-2.6.0.jsonl)).
  - Token counts use Pi’s character heuristic alongside earlier usage. Provider serialization, hidden overhead and tokenizer differences remain unmeasured. System deltas can overcount superseded sections. The final-context check sees messages at the router’s hook position. Another extension running later can still modify context or payloads. The first submitted prompt is included at admission, with later queued input checked at the context hook.
  - [Forecast evidence](SWITCH_ECONOMICS.md) contains one successful original-pool switch with comparable usage. There is insufficient independent, matched current-version data to validate a different cold-start forecaster.
  - `decision.alternative` prices the first other allowed model. That is exact for the current two-model pools, but a pool with three or more models would need one estimate per model.
  - Switch estimates use the pinned registry list prices. Groq's published `gpt-oss-20b` prices on 2026-12-12 match them. The reviewed Gemini Developer API pricing page did not list Gemini 3.5 Flash. Google Cloud's separate service corroborates the registry rates but cannot establish Developer API charges ([evidence/provider-documentation-2026-12-12.md](evidence/provider-documentation-2026-12-12.md)). Paid prices, billing tier and invoices are unverified.
- **Frozen receipts predate the label.** The five frozen Best receipts (`traces/Best/*.jsonl`, `runs/Best/*/metrics.json`) were written by 1.0.0 code. They carry only the unlabelled `pinnedAEstimatedCostUsd` (the uncached scenario, $0 for every Best task) and no `pinnedAEstimate` object. The label exists in receipts written by 2.5.0 and later ([traces/README.md](traces/README.md)).
- **Pinned-A estimate.** It assumes the same token counts and that another provider's cache reads would also have been cache reads on A. The uncached scenario is not a guaranteed upper bound. It is an estimate, never a measured saving.
- **Policy files.** The rule values live in `src/policy/config.ts` and the allowed models in `src/model-pools.json`. Engine thresholds live in the engine source, not in a policy file.
- Protected-path detection covers structured `path` fields and recognizable literal shell paths. It cannot resolve every expansion, symlink, glob, computed path or external process.
- The USD 2 ceiling is checked against Pi-reported usage and registry-based projections. It cannot guarantee invoiced spend.
- Accounting is branch-local across resume and fork. There is no cross-branch ledger, and a reopened parent is not reconciled with later child spending. Charges with no durable Pi assistant, compaction, `usage` or `branch_summary` entry cannot be counted. Missing or invalid usage in those entries blocks routed admission.
- In the original pool, Pi’s compaction and tree-summary requests bypass `before_provider_request`, so they fall outside router pacing and the turn deadline. Their reported cost is counted.

**Context**
- **Recovery routing depends on Pi configuration.**
  - The current code no longer edits requests. Pi applies the no-fallback, zero-price OpenRouter routing from `models.json` `modelOverrides.compat.openRouterRouting`, and the router fails closed if it is absent or altered.
  - The adapter writes that file to `${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}`. This is tested offline (`scripts/test_audit_results.py`) but has not run inside a live Harbor container, and no live run was made after the change.
  - Harbor 0.28.0's Pi agent moves Pi to an isolated config directory (`/tmp/harbor-pi-agent`) only for custom endpoints or MCP servers (`harbor/agents/installed/pi.py:495-507`).
  - Recovery uses the built-in `--provider openrouter` with neither, and install and run both go through `exec_as_agent` as the same user, so Pi reads the file the adapter wrote. This was checked by reading Harbor's source, not by a live run.
  - If a future Harbor setup does isolate the directory, the router blocks the request rather than sending it unguarded.
- **Switch-loss counts** (`switch_context.lost`) re-implement Pi 1.8.0's `transformMessages` rules for counting. They do not read Pi's transformed messages. The controlled test checks them against the actual outgoing Groq payload for one Gemini→Groq case with synthetic thinking parts only. Tool-call ID renormalization is counted as eligible calls, not confirmed changes.
- **Sub-task spec.** It has four fields and no dedicated observed-evidence field. Error output or findings the child needs must be written into `constraints`, or they are lost. `subtask_requested` records counts, not the spec text.
- **`/route` output.** In Harbor's print mode the explanation is written to the `route_command` trace. Nothing in the benchmark runner invokes `/route`.
- Context fingerprints compare Pi’s logical state at the same boundary. They do not prove semantic equivalence. Provider wire formats and model interpretation can differ, and local invalidation does not clear remote caches.
- Subtask handoff was tested with a real Pi 1.8.0 SDK host and intercepted transport. Pi’s shipped interactive, print/JSON and RPC hosts were inspected, not run end-to-end. Other SDK embeddings are unverified.

**Recovery pool** (see [RECOVERY.md](RECOVERY.md))
- Compaction and summarized tree navigation are vetoed, so a recovery session cannot shrink its context and fails at the model’s context limit.
- A nonzero reported cost blocks later turns but cannot prevent the call that incurred it.
- B’s `medium` effort is not transmitted to NVIDIA Lightning. Its catalog entry does not support a reasoning-effort parameter.
- Equal zero tariffs mean Best never makes a cost-motivated downgrade. Only P02, economy-to-frontier escalation and latency fallback can switch.
- The 5,000 ms recovery pacing is an assumption, not a published quota.

**Network and authorization**
- Harbor reported a public network policy and ignored `--allow-agent-host`. Endpoint restriction comes only from router validation, so restricted egress must not be claimed.
- Live smoke, held-out and recovery diagnostic runs each require explicit environment flags (`ROUTER_ALLOW_LIVE_SMOKE`, `ROUTER_ALLOW_OFFICIAL`, `ROUTER_ALLOW_RECOVERY_DIAGNOSTIC`) and a new run ID. Credential checks confirm presence only, not validity, quota or billing eligibility.

## 2. Current evidence gaps

- **Original-pool readiness.** No current-code run on the original Gemini/Groq pool has completed. The smoke `smoke-20261212-02` (source hashes match `198d3ee`) ended on a Gemini HTTP 429 free-tier daily limit. It is preserved in [evidence/original-pool-smoke-20261212-02/](evidence/original-pool-smoke-20261212-02/SOURCE.md). Recovery success does not establish original-pool readiness.
- **Recovery diagnostic is incomplete.** `diagnostic-20261212-01` ran arm A only. It scored 0/5, with 47 request events, 27 successful responses and 20 OpenRouter 429 `free-models-per-day` rejections. The arm checker stopped the run, so B and Best have no results.
- **OpenRouter quota accounting is not visible.** The preserved traces show 57 successful OpenRouter responses on 2026-12-12 against an advertised limit of 50. The router's counts are therefore not OpenRouter's counts, and the remaining allowance can only be checked in the account ([READINESS.md](READINESS.md#openrouter-quota)).
- **Recovery price ratio is unestablished.** Both recovery models have zero registry tariffs, so the required 3× difference is not shown, and recovery runs cannot test savings.
- **Recovery held-out performance is unestablished.** One successful smoke task does not establish held-out performance or relative model capability. Standalone Lightning API probes were run but not preserved, so their timings are no longer cited.
- **Invoices are unverified.** All costs are Pi registry-derived or provider-reported usage. OpenRouter reported $0 per call. Harbor recorded `cost_usd: null`. No invoice has been reconciled.
- **Cache TTLs are unmeasured.** Providers document lifetimes without guaranteeing them ([evidence/provider-documentation-2026-12-12.md](evidence/provider-documentation-2026-12-12.md)), and no lifetime has been measured here, so forecasts stay cold unless an operator sets a TTL. OpenRouter cache reads were observed in the diagnostic (837,344 tokens) without a TTL measurement.
- **Prediction outcomes depend on the reading.** Under the committed operational definition, P1=0, P2=0 and P3=1, for a Brier score of 0.1104667. That 0 means no documented matching event, not proof it never happened.
  - P1's floor was never exercised.
  - P2's raw provider payloads were not preserved across the window, and NVIDIA's 0 cache reads are unclassified.
  - Under the evidence-coverage reading, P1 and P2 are unresolved and the full-set score is undefined.
  - A narrow reading of P3 gives 0.1438.
  - See [PREDICTION_REVIEW.md](PREDICTION_REVIEW.md).
- **The frozen traces do not price the alternative model.** All five frozen Best records log a "switch" estimate equal to the stay estimate, because 1.0.0 priced the current model again (SE-1, fixed in 2.5.0). The traces are not rewritten. The Groq figures in RESULTS come from the replay.
- **No held-out switch.** No held-out run has recorded a successful cross-provider switch, a pass or a defined cost per pass. So switch estimates can't be checked against held-out reported usage, and context loss at a switch is shown only in tests and the tuning trace.
- **The current implementation has no held-out evaluation.** The frozen results describe 1.0.0 code only. The 2.6.0 replay of the five decisions is offline and counterfactual. The controlled evidence in `evidence/controlled/` comes from synthetic provider responses, not live runs.
- **Receipts can be missing.** A process killed before `session_shutdown` lacks a final receipt, as with frozen B pyinfra. The automatic on-screen summary is interactive only and is cumulative through the settled run. Headless, JSON and RPC callers can read the shutdown JSONL artifact.
- **Two rubric versions.** The published rubric (eight rows) and the six categories used by the evaluator were reconciled in [RUBRIC_AUDIT.md](RUBRIC_AUDIT.md), which assigns no score.
- **Submission limits.**
  - The runner takes only the fixed held-out list (`benchmarks/heldout.json`), the smoke task or the diagnostic, not an arbitrary list of task IDs.
  - `pi install … -l` was tested offline in isolated Pi directories. The standalone Harbor command was checked with `--print-config` and a separate local-task `--dry-run`. See [READINESS.md](READINESS.md#harbor-offline-validation).
  - DESIGN.md's two-page length was checked by one local render (headless Chrome, Letter and A4, 11 pt), not by the grader's renderer.
- **Unpreserved local artifacts.** Pi session logs and Harbor job logs for the smokes were not copied into `evidence/` because they hold prompts, model output and local paths. The earlier failed held-out attempt (`artifacts/heldout-previous-20261212-110453`) is local only.

## 3. Historical limitations of the frozen evaluation (`000e4fe`)

These are preserved as recorded for the official submission. Bracketed notes say what the current branch changed. They do not alter the frozen results.

- All 15 official trials and traces were collected. All rewards were zero, and one B trial timed out without a receipt. Best never switched and never completed a successful call.
- There is no invoice reconciliation or held-out cost calibration. Registry input and output price ratios are 8.82× and 25×; paid ratios are unverified.
- Cache TTL was a global zero and did not reproduce observed provider cache warmth.
- Protected-path detection is heuristic, and the budget guard used estimated future usage.
- The latency target was not enforced. [Current: P05 deadline and response-window admission exist but remain cooperative.]
- Pacing was session-local and quota failures remained possible. The frozen traces record 5/4/5 provider failures (A/B/Best) as `stopReason: error` without an HTTP status. Status codes seen in uncommitted local Pi logs are not claimed, because no committed file supports them.
- Fresh-subtask lifecycle and compaction lacked integration validation. [Current: covered by real-Pi tests with intercepted transport; no live end-to-end run.]
- Core tests did not establish extension type safety. [Current: typecheck against pinned Pi 1.8.0 declarations.]
- Baseline B retained protected-tool enforcement, which can confound the comparison. [Current: pinned A/B skip protected-tool intervention.]
- `/route off` did not restore the original model. [Current: it restores the last engineer-selected model and effort.]
- Effective thinking effort and network dispatch confirmation are absent from the frozen traces.
- Five held-out tasks cannot establish broad generalization.
- Runtime extraction into `/usr/local` depends on the container image. [Current: the recovery smoke and diagnostic extracted and ran the archived Pi 1.8.0 runtime in Harbor containers.]
- Earlier smoke evidence predates the freeze and is not proof of final-build behaviour.
- The first recovery experiment (`9c8d5b7`) used zero-priced GLM and Nemotron entries and was isolated from the evaluated implementation. [Current: recovery is a selectable pool on this branch; see RECOVERY.md.]
- Dependency installation reported two low-severity vulnerabilities. No forced upgrades were applied.

## 4. Historical limitations of later supplementary runs and tooling

These runs and tools are not part of the frozen evaluation. Bracketed notes describe the current state.

- The recovery runs at `972da4f` and `dc37616` (`smoke-20261212-04` and `diagnostic-20261212-01`) changed the OpenRouter request in the router hook. Their traces record `mutation: "recovery_price_guard"`, and they are not official results. [Current: Pi model configuration, verified rather than rewritten.]
- `scripts/check-harbor-arm.py` had no automated tests. It missed `tool_policy_block` and similar stop events, and skipped the recovery zero-cost check without launch provenance. [Current: 11 fixture tests; both gaps fixed.]
