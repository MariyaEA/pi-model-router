# Routing policy 2.6.0

## In plain language

The router picks which AI model answers each step of a coding task.

- **Models.** It switches between a stronger, pricier "frontier" model and a cheaper "economy" model. It never uses any other model.
- **Frontier is required when:**
  - the work touches `payments/` or `auth/` code;
  - the cheaper model keeps failing.
- **Economy is allowed** only after the task has made steady progress, and only if the estimate says switching saves money.
- **Limits per task.**
  - **Budget:** USD 2.
  - **Time:** 15 seconds for each step's request, with at least 5 seconds of that kept for the answer.
  - **When a limit can't be met:** the step stops rather than continuing outside policy.
- **Off-switch.** An engineer can turn routing off with `/route off` and on again with `/route on`. Turning it off restores their own model choice, but the allowed-model list and the payments/auth protection still apply.
- **Benchmark runs.** The baseline runs (A and B) stay pinned to one model and effort.

## Where the policy lives

- **Version and limits:** [src/policy/config.ts](src/policy/config.ts) holds version `2.6.0`, the protected directories (`payments`, `auth`), the minimum protected tier, the USD 2 ceiling, the 15,000 ms target, the 5,000 ms response window and the 3-step downgrade gate.
- **Allowed models:** [src/model-pools.json](src/model-pools.json) defines the allowed models, providers, endpoints, pacing intervals and cache-TTL variables for each pool:
  - `original`: Gemini 3.5 Flash as frontier and Groq `openai/gpt-oss-20b` as economy;
  - `recovery`: OpenRouter Nemotron 3 Ultra `:free` as frontier and NVIDIA Nemotron 3.5 Lightning as economy.
- **Engine thresholds** are in the engine files listed under [Decision engines](#decision-engines).

## Rules

| Rule | What it does | Why it exists | Enforced in |
|---|---|---|---|
| P01 Allowed models | Every request must use a model from the active pool. An unknown engine choice becomes the frontier model. Missing pricing or a failed model change blocks the step. | Cost and behaviour are only understood for vetted models. | `enforcePolicy` ([src/policy/enforce.ts](src/policy/enforce.ts)); router `turn_start`, `tool_call` |
| P02 Protected floor | Work that touches `payments/` or `auth/` must use the frontier tier. Economy-tier tool calls on those paths are blocked. | Mistakes in security and money code cost more than any saving. | `enforcePolicy`, `isProtectedPath`; router `tool_call` |
| P03 Step-down gate | Moving to economy requires 3 successful steps and no active tool or test failure. | Downgrading in the middle of a struggle tends to cause more failures. | `enforcePolicy` |
| P04 Budget | Blocks a step when recorded spend reaches USD 2, when the planned call would exceed what remains, or when usage data is invalid. | Keeps one task from running up cost, and refuses to route blind. | `enforcePolicy`; `RoutingCoordinator.decide` (`projected_budget`); router `turn_start` and `before_provider_request` |
| P05 Deadline | Each routed step gets 15 s. A model may be chosen only if it can be called with at least 5 s left. | Keeps routing from making the agent slow. | `TurnDeadline`, `hasResponseHeadroom`; router pacing and `before_provider_request` |
| Step-up | Move to frontier after repeated failures (thresholds below). Required switch; no savings needed. | Hard steps need the stronger model. | engines, then `enforcePolicy` |
| No-switch rule | An optional switch happens only if the estimate says it saves money. Exception: if the current model can't answer in time, the other allowed model may be used even at higher cost, subject to P01–P04. | A switch throws away a warm cache; it must pay for itself. | `estimateSwitch`; `RoutingCoordinator.decide` |
| Recovery safeguards | Recovery pool only: zero-price endpoints, no provider fallback, no summaries, stop on any reported charge (details below). | The recovery pool has a strict zero-cost constraint. | router `recoveryRegistryIsSafe`, `before_provider_request`, `vetoRecoverySummary`, `recoveryCharged` |

The engine only proposes a model and effort. The policy rules run after the engine and always win. The full code and test map is in the [appendix](#appendix-implementation-detail).

## Version history

- **1.0.0** (commit `000e4fe`): the version that produced **all frozen held-out results** in [RESULTS.md](RESULTS.md).
  - It had P01–P04 and listed the allowed models in `src/policy/config.ts`.
  - The latency target was recorded but **not enforced**.
  - A zero cache-write rate was replaced by the input rate.
- **2.2.0** (commit `cacdfec`): added P05 deadline and response-window enforcement, explicit routed, manual and pinned modes, and the latency fallback.
- **2.3.0** (commit `198d3ee`): cache-aware forecasts; zero write rates kept as zero.
- **Unversioned changes, still labelled 2.3.0:**
  - Commit `972da4f` added the recovery pool and its safeguards: zero-price checks, OpenRouter no-fallback fields added in the request hook, the summary veto, and a stop on any reported charge. It also moved the allowed models from `config.ts` into `src/model-pools.json`.
  - Commit `dc37616` replaced the recovery economy model.
  - Original-pool behaviour did not change, because the charge stop applies only to recovery-pool usage.
- **2.4.0** (commit `203293e`) covers those changes and three new ones:
  - The recovery routing now comes from Pi model configuration, and the router only checks it, so it no longer edits the request.
  - The arm checker also stops on `tool_policy_block`, `historical_usage_invalid` and `subtask_initialization_failed`.
  - The arm checker now checks recovery receipts even when the launch provenance file is missing.

- **2.5.0**. The rules P01–P05, their thresholds and their order are unchanged. The changes are in what is recorded and shown:
  - Every decision records `decision.alternative`. This is the other allowed model priced on the same inputs, with policy eligibility, dispatch eligibility and whether a switch is permitted. In 1.0.0–2.4.0 a stay's "switch" estimate priced the current model again. The new field is economics only and never selects a model.
  - Receipts add `pinnedAEstimate`, labelled "ESTIMATE — counterfactual, not measured spend or verified savings". It reprices the reported token components at A's rates. The older `pinnedAEstimatedCostUsd` and `estimatedCounterfactualDifferenceUsd` fields are kept for compatibility. They hold the uncached scenario.
  - `/route` explains up to the latest five decisions in plain words.
  - `switch_context.lost`, `firstRequestAfterSwitch` and a counts-only `subtask_requested` record what a switch or sub-task keeps and drops.

- **2.6.0** (current) estimates summed local inputs, including the submitted prompt and tool definitions, and reapplies P04 before dispatch if final context or an expired cache assumption raises projected cost. Policy thresholds are unchanged. The interactive receipt notification uses the existing receipt data and does not change routing, enforcement, accounting, or the shutdown artifact. It requires no policy version increment.

The five frozen Best decisions were replayed offline through the 2.6.0 coordinator with the recorded forecast inputs. Those inputs cannot reconstruct the final request or rerun the live context estimator. Both engines still stay, and the recorded Groq alternative is $0.00045554, or $0.00054377 for hermes, which P03 does not permit ([evidence/replay/](evidence/replay/frozen-best-decisions-policy-2.6.0.jsonl), `npx vitest run tests/replay`).

## Appendix: implementation detail

### Rule-to-code map

| Rule | Source and function | Regression tests |
|---|---|---|
| P01 allowlist | `enforcePolicy` in [src/policy/enforce.ts](src/policy/enforce.ts) (unknown recommendation → pool frontier); router `turn_start` and `tool_call` in [extensions/router.ts](extensions/router.ts) (active model must be in `pool.allowed`); pinned start-up check in `installRouter` | `policy.test.ts` “P01 rejects an unknown model”, “uses canonical model metadata”; `router-events.test.ts` “reports missing active model and pricing as explicit policy blocks” |
| P02 protected floor | `enforcePolicy` (recommendation → frontier, `high`; `requiresModelChange`); `isProtectedPath`, `protectedShellPaths`; router `tool_call` blocks an economy-tier tool call on observed protected work | `policy.test.ts` P02 payments/authentication, Windows paths, “ignores engine attempts to override the floor”; `coordinator.test.ts` “enforces the security floor despite higher cost”; `pi-runtime.test.ts` “enforces the same protected floor with the %s engine”; `router-events.test.ts` “blocks economy-tier access to protected paths” |
| P03 downgrade gate | `enforcePolicy` (frontier→economy needs `minimumDowngradeSuccesses` = 3 and no active tool or test failure) | `policy.test.ts` “P03 blocks premature downgrades”, “P03 blocks downgrades with active failures”, “permits safe downgrades”; `coordinator.test.ts` “blocks economy fallback before the P03 stable-progress threshold” |
| P04 budget | `enforcePolicy` (accumulated spend ≥ USD 2 or invalid → block); `RoutingCoordinator.decide` in [src/routing/coordinator.ts](src/routing/coordinator.ts) (`projected_budget`); router `turn_start` (`invalid_usage`) and `before_provider_request` (final-context projected budget) | `policy.test.ts` P04 cases; `coordinator.test.ts` budget and projected-budget cases; `pi-runtime.test.ts` “blocks a projected-budget overrun before dispatch…” |
| P05 deadline and response window | `TurnDeadline` in [src/routing/turn-deadline.ts](src/routing/turn-deadline.ts); `hasResponseHeadroom` and `canDispatch` in `RoutingCoordinator.decide`; router `eligibleDispatchAt`, `paceProvider`, `before_provider_request` | `turn-deadline.test.ts`; `pi-runtime.test.ts` deadline, pacing, retry-backoff and headroom cases (“switches to ready Google instead of leaving Groq one millisecond to respond”, “blocks after pacing when elapsed time consumes the response reserve”, “counts Pi retry backoff against the original deadline”) |
| Economics | `estimateSwitch` and `estimateCall` in [src/economics/estimator.ts](src/economics/estimator.ts); `fromRegistryCost` in [src/economics/provider-pricing.ts](src/economics/provider-pricing.ts); `forecastOutput` in [src/economics/forecast.ts](src/economics/forecast.ts); `RoutingCoordinator.decide` and `alternativeFor` in [src/routing/coordinator.ts](src/routing/coordinator.ts) | `economics.test.ts`, `forecast.test.ts`, `coordinator.test.ts`, `switch-economics.test.ts` (historical calls 4 and 5, break-evens, alternative estimate, floor precedence) |
| Explanation | `describeStatus`, `describeDecision`, `repriceAtA` and `pinnedAEstimate` in [src/explain/route-status.ts](src/explain/route-status.ts); router `/route` command and `receipt()` | `route-status.test.ts`; [Pi receipt lifecycle test](tests/integration/pi-runtime.test.ts#L199) |

### Decision engines

Both engines are deterministic and make no LLM call. [createEngine](src/engines/index.ts) selects one from `ROUTER_ENGINE`; `rules` is the default and the benchmark runner exports `rules`.

| Engine | Escalate to frontier, `high` | Downgrade to economy, `low` | Otherwise |
|---|---|---|---|
| [RulesEngine](src/engines/rules-engine.ts) | ≥ 2 consecutive tool failures, or ≥ 2 consecutive test failures | ≥ 3 successful steps (failures checked first) | current model, `medium` |
| [AdaptiveEngine](src/engines/adaptive-engine.ts) | risk ≥ 4, where risk = 2 × tool failures + 3 × test failures | risk = 0 and ≥ 3 successful steps | current model, `medium` |

Tests: `rules-engine.test.ts`, `adaptive-engine.test.ts`, and engine-parametrised cases in `pi-runtime.test.ts`. An engine output is only a proposal. `RoutingCoordinator.decide` always passes it through `enforcePolicy` before economics and readiness, so neither engine can bypass P01–P04. An economy-to-frontier escalation is a required switch and does not need positive savings. A frontier-to-economy downgrade is optional: it must pass P03, show positive estimated savings, and be dispatchable within the response window.

### Deadline and latency

A routed turn starts on Pi’s `turn_start` event and ends at successful assistant response completion, cancellation, or final run settlement after an unsuccessful response. Routing, model selection, provider pacing, transport, and retry backoff consume the same monotonic budget. A Pi retry following an error retains the previous deadline. A new model call after tool execution gets a new deadline. Work before `turn_start`, tool execution after a successful response, and independent Pi operations such as manual compaction and background cache warming are outside this measurement.

The watchdog and policy blocks call the public Pi extension context’s `abort()` method. This terminates the active agent run and can end a headless benchmark task. Pacing waits also observe cancellation. The router checks remaining time before returning control from the provider payload hook. The hook can transform a payload and offers no veto or transport timeout field. In controlled Pi tests, Groq stopped before Fetch, while the Google adapter invoked Fetch with an already-aborted signal. The simulated transport rejected it before dispatch. A separate test passed that already-aborted signal to Node 26 Fetch with a fail-on-use dispatcher. Fetch rejected with the abort reason and did not invoke the dispatcher. Cancellation is cooperative. Event-loop delays, non-cooperative operations, and work already received by a provider can exceed the local timing boundary. This policy does not guarantee remote termination or a strict real-time wall-clock bound.

`turn_timeout` is emitted once per expired deadline and carries the first turn ID and current attempt ID. An aborted Pi assistant message may still provide an additional usage record. `providerLatencyMs` measures from the pre-provider hook after pacing to the matching assistant message, including transport-internal retries and local stream handling. It excludes routing, pacing, and Pi-level backoff before that attempt. A missing hook timestamp yields a null measurement. The router derives each provider’s earliest dispatch time from the last admitted payload handoff and the existing pacing interval (see the table below). Pacing intervals come from [src/model-pools.json](src/model-pools.json) through `selectModelPool` in [src/models.ts](src/models.ts):

| Pool | Frontier interval | Economy interval | Basis |
|---|---:|---:|---|
| `original` (default) | Google 13,000 ms | Groq 65,000 ms | Set before the freeze in response to observed quota errors |
| `recovery` | OpenRouter 5,000 ms | NVIDIA 5,000 ms | Local assumption; not a published provider quota |

It reserves `ROUTER_MIN_RESPONSE_MS` (default **5,000 ms**, a conservative engineering assumption). The frozen run’s observed A and B call medians were 3,039 ms and 842 ms. Those mixed-outcome measurements excluded pacing and do not calibrate a provider-specific bound. The default gives more response time than either recorded median and still permits responses to exceed the deadline. A positive integer up to the turn deadline can override the default.

Admission checks the earliest dispatch time against the remaining turn budget and response window. A provider with exactly the reserved window remaining is eligible. If an optional switch lacks headroom, the router stays only when the current choice passes policy, budget, and readiness. If staying lacks headroom, the router may choose the other allowlisted model even when estimated cost rises. It submits that choice to the same policy, including downgrade prerequisites, and the projected budget. The fallback proposes `medium` thinking effort. Policy can override the model or effort, and Pi can clamp the applied effort to the model’s supported levels. The fallback proceeds only if policy still approves the alternate model. Alternative selection assumes the current two-model allowlist and evaluates only the other model. Mandatory frontier escalation cannot fall back to economy. When no compliant choice has headroom, the router emits `provider_not_ready` unless another policy block takes precedence. The payload hook checks the window before pacing and again after the wait.

Local admission blocks do not restart cooldown. Pi’s payload hook does not confirm network dispatch. After handoff, the router conservatively counts the attempt even if a downstream adapter aborts without sending. Local history does not reflect other processes, provider quotas, or adapter-internal attempts. When a latency fallback is selected, the decision trace retains the initial policy result as `initialPolicy` alongside the final `policy`. Decision traces distinguish the engine proposal, policy recommendation, planned effort, and a separate `decision_applied` record with the Pi-reported effective effort. The request trace records the effort reported at payload handoff.

### Operating modes

| Mode | Selection and behavior |
|---|---|
| Routed | Independent policy, engine decisions, optional model/effort changes, projected-budget enforcement, and deadline-bounded pacing. |
| Manual | `/route off` restores the last model and effective effort selected by the engineer, initially the session’s starting selection. The command checks the saved model’s registration, configured authentication, and known thinking support before cancelling an active run, then waits for Pi to settle before restoration. It clears transient turn blocks and stops automatic routing, routing deadlines, projected-budget checks, and router-owned pacing. Allowlist and protected-path controls remain mandatory. Requests observed in manual mode still contribute to the pacing history used after routing resumes. `/route on` captures the current manual selection and resumes routing. A failed restoration is recorded and leaves the mode routed. Pi’s preflight cannot guarantee that the later model or effort mutation succeeds. If that mutation fails after cancellation, the interrupted run cannot be resumed by the command. Pi can apply the model change before an effort restoration failure, so the failure record includes the resulting selection. |
| Pinned benchmark | Set `ROUTER_MODE=pinned`, `ROUTER_PIN_MODEL`, and `ROUTER_PIN_EFFORT`. Pi is launched with the declared model and effort. The extension rejects mismatches at turn admission and at the payload hook. Both mode commands are rejected. This evaluation mode retains passive measurements and the pin guard. Router decisions, pacing, deadlines, budget enforcement, and protected-tool intervention are excluded from the baselines. |

Passive context, request, tool outcome, usage, and receipt traces remain available in all modes. When a run with recorded calls settles, the interactive UI displays one cumulative session receipt summary. Print, JSON and RPC have no automatic receipt text. The shutdown JSONL receipt remains the persistent artifact. `ROUTER_MODE=manual` starts with routing disabled. The legacy `ROUTER_ENABLED=false` setting selects manual mode when `ROUTER_MODE` is absent.

The benchmark runner shares Pi 1.8.0, the configured initial effort of `medium`, the adapter, evaluation task selection, Harbor retry configuration, and passive instrumentation across A, B, and Best. A pins the frontier model and B pins the economy model. Best begins on the frontier model and uses routed controls. The protected-tool guard, budget, deadline, and pacing are treatment differences. They can affect success, latency, and spend independently of model choice. This setup compares complete operating modes and cannot isolate a causal effect of switching alone. Historical run configurations and results are preserved.

### Enforcement boundaries

The path guard checks structured tool `path` fields and recognizable literal paths in shell tool commands. It matches whole directory segments case-insensitively and accepts either path separator. The guard cannot resolve every shell expansion, symlink, glob, computed path, nested operation, tool default, or external process. It provides an application-level guard for observed paths. Filesystem isolation must be enforced outside the router when complete coverage is required.

The budget uses Pi usage and registry-based call estimates. Provider-side billing, retries inside the adapter, auxiliary requests, and actual output length can differ from the projection. The USD 2 policy is an estimated admission ceiling and cannot guarantee invoiced spend.

### Context lifecycle

A routed model switch compares the same Pi session projection, system prompt, and active tool declarations before and after selection. A mismatch blocks the turn. Model changes and successful compaction invalidate local prefix assumptions. Compaction retains protected-path and budget state. In the original pool, Pi’s default summarizer bypasses the provider payload hook, so its requests are outside router-owned pacing and request deadline enforcement. Reported summary cost enters task accounting. The recovery pool vetoes these summaries (see below). Missing or invalid summary usage makes routed accounting unreliable.

A fresh subtask receives the opening task balance, invalid-accounting status, observed protected paths, and the relevant files from its specification. Its first request uses the same routed allowlist, floor, budget, and deadline checks. An inherited protected path or a protected relevant file requires the frontier tier before that request. An invalid or unacknowledged handoff blocks child requests even in manual mode. Reopen a valid parent and reissue the subtask, or start a new unrelated session to recover.

On startup, resume, or fork, the router reconstructs accounting from Pi’s raw selected branch, including entries compacted out of the projected conversation. It counts recorded assistant messages, compaction usage, standalone `usage` entries, and `branch_summary` usage once, restores protected paths from recorded tool inputs and applicable metadata, and starts with cold cache assumptions. A copied, acknowledged child marker carries its opening balance and relevant files into a Pi fork. Missing or invalid historical usage blocks routed admission. Manual mode retains its budget exception for unreliable usage, while invalid handoff state always blocks. Accounting is branch-local across runtime replacement. It cannot reconcile concurrent siblings, other processes, or a reopened parent with later child spending.


### Forecast and reporting rules

[RoutingCoordinator.decide](src/routing/coordinator.ts) applies the independent policy before economics, checks dispatch readiness and projected budget, and records its reason. [enforcePolicy](src/policy/enforce.ts) implements P01–P04. The router’s `turn_start`, `tool_call`, and `before_provider_request` handlers cover active selection, tool paths, and the P05 deadline. A protected escalation or an admitted latency fallback may override the cheapest forecast, subject to the independent rules.

Forecast v2 uses a recent per-model p75 over up to eight successful output counts. With no samples it uses a 1,000-token engineering assumption. The local estimate adds projected conversation, system instructions, tool definitions and the first prompt that Pi has yet to persist at turn start. It takes the maximum of this local total, Pi’s overlapping context estimate and the last observed input count. At the final context hook, the router estimates the visible request again. Before dispatch, after pacing, it preserves the higher input estimate, removes invalidated or expired cache discounts, emits `dispatch_reprice` and checks P04 again. The payload and model choice remain intact at this boundary. The reusable portion additionally requires the same session and model, a matching ordered logical prefix and tool schema, a successful cache-read observation, and a configured model TTL. The router checks the logical prefix at Pi’s final context hook before retaining observations. The default TTL is 0. Groq documents expiry after 2 hours without use and Google a best-effort implicit TTL of up to 24 hours, but neither guarantees retention and no lifetime was measured ([evidence/provider-documentation-2026-12-12.md](evidence/provider-documentation-2026-12-12.md)). `ROUTER_GEMINI_CACHE_TTL_MS` and `ROUTER_GROQ_CACHE_TTL_MS` (original pool) and `ROUTER_OPENROUTER_CACHE_TTL_MS` and `ROUTER_NVIDIA_CACHE_TTL_MS` (recovery pool) opt into operator assumptions. Matching context is necessary for reuse in the model and does not establish provider-side reuse.

A registry cache-write rate of zero remains zero. Only an absent rate falls back to the input rate. For these adapters the forecast models ordinary input on a miss and does not assume explicit cache writes. Matched successful usage receives signed and absolute error, with volume, cache and residual pricing components.

**Pinned-A estimate.** The receipt and `/route` show `pinnedAEstimate`, labelled **"ESTIMATE — counterfactual, not measured spend or verified savings"**.

- **Method:** each assistant call's reported uncached input, cache read, cache write and output tokens are repriced at configuration A's registry rates (`repriceAtA`).
- **Assumptions:**
  - A would have used the same token counts.
  - Cache reads reported by another provider would also have been cache reads on A. This is the component-preserving assumption; A's cache may not have been warm.
- **Pinned to A itself:** if the session was pinned to A, the estimate equals the reported cost.
- **Uncached scenario:** every input token at A's uncached rate. It is a scenario under the same token counts, not a guaranteed upper bound.
- **Legacy fields:** `pinnedAEstimatedCostUsd` and `estimatedCounterfactualDifferenceUsd` keep their 1.0.0 meaning, the uncached scenario. The frozen A copier receipt shows $0.412383 against $0.1861851 reported for that same pinned-A run, so the legacy difference is not a saving.
- **Not a saving:** no figure here establishes realized savings.

In benchmark mode (`ROUTER_BENCHMARK=1`, set by the Harbor adapter) and in every recovery-pool session, the extension vetoes Pi cache warming in A, B and Best. The original frozen traces do not establish the historical warming configuration. Auxiliary usage and branch summaries are accounted when Pi supplies durable entries. Compaction and other auxiliary categories are independent from assistant forecast reconciliation.

### Recovery pool safeguards

`ROUTER_MODEL_POOL=recovery` replaces the allowlist, engines’ frontier and economy targets, pacing and TTL variables with the recovery pool. Every policy rule above applies unchanged to the new models. The extra controls are in [extensions/router.ts](extensions/router.ts) and [src/models.ts](src/models.ts):

| Safeguard | Source | Behaviour | Tests (`pi-runtime.test.ts`, recovery block) |
|---|---|---|---|
| Endpoint and zero tariff | `recoveryRegistryIsSafe`, router `recoveryConfigurationValid` | Both catalog entries must match the configured `baseUrl` and have zero input, output, cache-read and cache-write tariffs. Checked at `turn_start` in every mode and again before dispatch. Failure: `recovery_registry_mismatch`, no request. | “blocks every recovery mode before transport when the %s registry entry is unsafe” (endpoint and tariff) |
| Exact model, no fallback | `src/model-pools.json` `openRouterRouting` → Pi `models.json` `modelOverrides.compat.openRouterRouting` (written by the adapter, `recoveryModelsJson`); router `recoveryRegistryIsSafe` and `before_provider_request` verify with `openRouterRoutingSatisfies` | Pi itself sends `provider.allow_fallbacks: false` and zero `max_price` for the OpenRouter model. The router never rewrites the request. Each price must be the number 0: booleans, strings (including `"0"` and whitespace), arrays, objects, bigints and NaN are rejected rather than coerced. A malformed requirement in `model-pools.json` also fails closed. A registry entry without that routing fails with `recovery_registry_mismatch`. A payload whose `model` differs, which carries a `models` list, or whose routing was changed, fails with `recovery_request_mismatch`. Neither sends a request. | “sends OpenRouter zero-price routing from Pi model configuration without rewriting the request”; “fails closed instead of repairing %s OpenRouter routing configuration”; “blocks a recovery payload whose provider routing changed after configuration”; “blocks a recovery payload with an injected alternate model before transport”; `tests/unit/models.test.ts` |
| Cache warming | router `cache_warming_decision` | Always vetoed in recovery. | — (benchmark veto covered by “vetoes Pi cache warming for benchmark mode %s”) |
| Summary veto | router `vetoRecoverySummary` on `session_before_compact` and `session_before_tree` | Pi 1.8.0 sends these requests outside `before_provider_request`. They inherit the configured OpenRouter routing, but the router cannot verify, pace or cost-check them before dispatch. Recovery cancels every compaction and every summarized tree navigation (`recovery_summary_vetoed`). A recovery session cannot shrink its context. | “vetoes recovery compaction before its summary request”; “vetoes recovery tree summaries but allows navigation without a summary” |
| Nonzero cost | router `message_end`, `recoveryCharged` checked in `turn_start` | A reported cost above zero marks usage invalid and blocks every later turn in all modes (`recovery_nonzero_usage`). It cannot prevent the charge that triggered it. | “stops %s recovery after a nonzero reported cost” |
| Arm and report checks | [check-harbor-arm.py](scripts/check-harbor-arm.py), [audit-results.py](scripts/audit-results.py) | The checker stops on:<br>• a wrong trial count, or a missing, duplicate or unexpected task;<br>• a Harbor exception;<br>• a missing reward, trace or receipt;<br>• any `STOP_EVENTS` trace event;<br>• a recovery receipt that isn't `modelPool: recovery` with `reportedCostUsd` 0.<br><br>Recovery held-out runs must carry `recovery_diagnostic` provenance and are labelled non-official. | `scripts/test_check_harbor_arm.py` (11 fixture tests); `test_recovery_*` and `test_official_results_exclude_recovery_evidence` in `scripts/test_audit_results.py` |

**Effort transmission.** The pin guard compares Pi’s thinking level, not the wire payload. For OpenRouter, Pi sends `reasoning.effort` through the model’s thinking-level map. The NVIDIA Lightning catalog entry sets `supportsReasoningEffort: false` and has no thinking format or budget field, so Pi sends no reasoning parameter. B’s `medium` effort exists in Pi state only.

**Equal zero tariffs.** Every recovery stay and switch estimate is $0, so an optional downgrade never has positive savings and does not occur. Mandatory switches remain possible: P02, economy-to-frontier escalation, and the latency fallback when the current provider lacks response headroom.
