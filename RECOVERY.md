# Provider recovery experiments

Recovery runs are supplementary diagnostics. None of them is an official evaluation, and none replaces the frozen held-out results in [RESULTS.md](RESULTS.md).

| Stage | Commit | Evidence | Status |
|---|---|---|---|
| Original evaluated implementation | `000e4fe` | `runs/`, `traces/`, [RESULTS.md](RESULTS.md) | Official, frozen |
| First recovery experiment (GLM economy) | `9c8d5b7` | `evidence/recovery-smoke/` | Historical smoke |
| Configurable recovery pool and zero-cost safeguards | `972da4f` | Controlled tests only | Implementation |
| Lightning economy model | `dc37616` | Implementation used by the two runs below | Current recovery configuration |
| Latest successful recovery smoke `smoke-20261212-04` | run at `dc37616` | `evidence/recovery-lightning-smoke/` | Smoke, all three arms passed |
| Incomplete recovery diagnostic `diagnostic-20261212-01` | run at `1b52dc6` (evidence-only commit on top of `dc37616`) | `evidence/recovery-lightning-diagnostic/A/` | Stopped after A by quota exhaustion |

No implementation file under `src/`, `extensions/`, `scripts/`, `benchmarks/` or `tests/` changed between `dc37616` and the current branch head. The later commits add evidence only.

## Recovery pool

| Pool | Frontier (A, Best start) | Economy (B) |
|---|---|---|
| `original` (default) | `google/gemini-3.5-flash` | `groq/openai/gpt-oss-20b` |
| `recovery` | `openrouter/nvidia/nemotron-3-ultra-550b-a55b:free` | `nvidia/nvidia/nemotron-3.5-lightning-30b-a3b` |

Both recovery catalog entries have **zero** input, output, cache-read and cache-write registry tariffs in Pi 1.8.0. The required 3× pricing difference between the arms is therefore **not established**, and recovery runs cannot test cost savings. A zero registry tariff is not an invoice. Relative model capability is not established.

## Latest successful smoke: `smoke-20261212-04`

Run with `ROUTER_MODEL_POOL=recovery` on the repository smoke task. The launch manifest records `model_pool: recovery`, `evaluation_kind: smoke`, `official_evaluation_eligible: false`, 5,000 ms pacing per provider and no cache TTL overrides. The traces in `evidence/recovery-lightning-smoke/` are byte-identical to the Harbor job artifacts.

| Arm | Model | Reward | Harbor runtime | Calls | Tool outcomes (failed) | Input / cache read / output tokens | Median provider ms | Switches | Receipt reported cost |
|---|---|---:|---:|---:|---:|---|---:|---:|---:|
| A (pinned) | OpenRouter Nemotron Ultra | 1 | 37.26 s | 6 | 5 (0) | 11,209 / 0 / 290 | 2,162 | 0 | $0 |
| B (pinned) | NVIDIA Nemotron Lightning | 1 | 23.06 s | 4 | 5 (0) | 7,023 / 0 / 351 | 1,760 | 0 | $0 |
| Best (routed, rules) | OpenRouter Nemotron Ultra | 1 | 45.85 s | 6 | 5 (0) | 11,166 / 0 / 268 | 2,357 | 0 | $0 |

Runtime is Harbor’s job `finished_at − started_at`. Every arm had zero Harbor exceptions and zero errored trials. Every call ended `toolUse` or `stop`; none failed. Token sums from the router traces equal Harbor’s `n_input_tokens` and `n_output_tokens` exactly. No arm recorded a cache read, so each receipt’s `cacheHitRate` is 0. Every arm has one receipt with `missingUsage: 0` and `usageAccountingIncomplete: false`.

**Cost sources differ by provider:**

- **OpenRouter (A and Best):** each Pi usage record has `totalFromProvider: true`. Pi replaced the catalog total with OpenRouter’s reported cost, which was $0 on all 12 calls.
- **NVIDIA (B):** `totalFromProvider: false`. The $0 comes from Pi’s registry tariffs, not from a provider-reported charge.
- **Harbor:** `cost_usd` is `null` in all three job results. Harbor recorded no cost, and that null is not a measured zero.

None of these is an invoice.

**Best routing.**
- Calls 1–3: the rules engine recommended staying on the frontier model at `medium`, because fewer than three successful steps had been recorded.
- Calls 4–6: after three successful steps it recommended the economy model at `low`. No policy rule applied. The coordinator kept the frontier model with the reason “Candidate does not reduce estimated cost”. Projected stay and switch costs were both $0, so estimated savings were zero and an optional downgrade was not justified.
- Pacing: four waits before calls 3–6 totalled 12,445 ms.

This shows that a cost-free downgrade is rejected. It does not show a successful cross-provider switch.

**Safeguards observed:**
- Every OpenRouter request trace records `mutation: recovery_price_guard`, meaning the router itself added the no-fallback and maximum-price fields at `dc37616`. NVIDIA requests record `mutation: none`. The current code (policy 2.4.0) no longer edits requests. Pi applies the same fields from model configuration, and the router verifies them. That configuration has not been run live.
- `session_start` records `cacheWarmingVeto: true` in all arms.
- No `budget_or_policy_block`, `recovery_nonzero_usage` or summary veto occurred.

The Harbor job logs show the Pi command lines:
- `--provider openrouter --model nvidia/nemotron-3-ultra-550b-a55b:free --thinking medium` for A and Best;
- `--model nvidia/nvidia/nemotron-3.5-lightning-30b-a3b --thinking medium` for B.

Harbor reported that its effective network policy was public and ignored the run-specific host allowlist.

## Incomplete diagnostic: `diagnostic-20261212-01`

Run with `ROUTER_MODEL_POOL=recovery`, `ROUTER_ALLOW_OFFICIAL=1` and `ROUTER_ALLOW_RECOVERY_DIAGNOSTIC=1` on the five held-out tasks. The manifest records `evaluation_kind: recovery_diagnostic` and `official_evaluation_eligible: false`. Only arm A ran, from 17:12:10 to 17:28:14 local time. All five evidence traces are byte-identical to the Harbor artifacts.

| Task | Reward | Calls | Successful / failed calls | Tool outcomes (failed) | Uncached input / cache read / output |
|---|---:|---:|---|---:|---|
| copier-org__copier-2646 | 0 | 31 | 27 / 4 | 27 (2) | 113,157 / 837,344 / 7,432 |
| olofk__fusesoc-776_interface | 0 | 4 | 0 / 4 | 0 | 0 / 0 / 0 |
| pyinfra-dev__pyinfra-1679_interface | 0 | 4 | 0 / 4 | 0 | 0 / 0 / 0 |
| sigma67__ytmusicapi-909_interface | 0 | 4 | 0 / 4 | 0 | 0 / 0 / 0 |
| nesquena__hermes-webui-330_interface | 0 | 4 | 0 / 4 | 0 | 0 / 0 / 0 |
| **Total A** | **0/5** | **47** | **27 / 20** | **27 (2)** | **113,157 / 837,344 / 7,432** |

- **Failures:** there were 20 `provider_failure` events, four per trial: the original attempt plus Pi’s three automatic retries. Each trial’s `provider-error.jsonl` records the final error. It is OpenRouter HTTP 429 “Rate limit exceeded: free-models-per-day”, with `X-RateLimit-Limit: 50`, `X-RateLimit-Remaining: 0` and `limit_source: openrouter_free_tier_daily`. This is quota exhaustion of the OpenRouter free tier. The evidence does not show which earlier same-day requests counted toward the limit.
- **Harbor:** it recorded zero exceptions and zero errored trials, so the failures appear only in the router traces and Pi error logs.
- **Cache:** copier recorded 837,344 cache-read tokens against a 950,501-token input denominator, a hit rate of 0.881. Harbor reported the same 950,501 input and 837,344 cache tokens. This is the first observed OpenRouter cache reuse. The OpenRouter cache TTL was not configured, so forecasts would still treat that cache as cold. A is pinned and made no routing decisions.
- **Cost:** the 27 successful calls carry an OpenRouter-reported cost of $0. The 20 failed calls carry no provider cost. All five receipts are present, each with `reportedCostUsd: 0` and `missingUsage: 0`.
- **Latency:** the reporter gives a median of 3,039 ms and a nearest-rank p95 of 19,451 ms over 47 samples, which include the failed attempts. Recorded pacing is 0 ms and there were no switches.

**Why B and Best did not run:** the runner calls `scripts/check-harbor-arm.py` after each arm under `set -euo pipefail`. On arm A the checker raises `STOP: inspect provider/policy failure` at the copier trace, because `provider_failure` events are present. That ends the runner before B starts. B and Best have no trials, so no reward, cost or latency is assigned to them. `audit-results.py --jobs … --allow-partial` reports them as null with `graded: 0`. Without `--allow-partial`, the reporter rejects the run as missing configurations.

## What the recovery evidence does and does not show

- The smoke shows that the current router, the Harbor adapter, the extracted Pi runtime and the recovery endpoints can complete one non-held-out task in all three arms with zero reported cost.
- A successful smoke does **not** establish held-out performance. The only held-out recovery evidence is arm A of the incomplete diagnostic: 0/5, with four trials ending on quota errors before any successful call.
- The recovery pool does **not** establish the required 3× price difference. Its equal zero tariffs mean Best cannot make a cost-motivated downgrade.
- Recovery results do not establish original-pool readiness. The original Gemini/Groq pool has different credentials, quotas and tariffs.

## Recovery safeguards (current implementation)

See [POLICY.md](POLICY.md#recovery-pool-safeguards) for the source and tests behind each item.

- Both recovery catalog entries must match their configured endpoint and have explicit zero tariffs. Otherwise every recovery turn is blocked in every mode before transport (`recovery_registry_mismatch`).
- The outbound payload must name the exact recovery model and must not carry a `models` list (`recovery_request_mismatch`).
- The OpenRouter no-fallback, zero-price routing (`allow_fallbacks: false` and every `max_price` field 0) comes from Pi's `models.json` (`modelOverrides.compat.openRouterRouting`). The Harbor adapter writes that file from `src/model-pools.json`. The router never rewrites the request. It verifies the routing in the registry entry (`recovery_registry_mismatch`) and in the payload (`recovery_request_mismatch`), and blocks before transport if either is missing or altered. A price counts as zero only if it is the number 0, never a coerced boolean, string, array or object.
- Cache warming is vetoed.
- Pi 1.8.0 sends compaction and tree-summary requests outside `before_provider_request`. They inherit the model-configured routing, but the router cannot verify, pace or cost-check them first. Recovery cancels every compaction and every summarized tree navigation before the request (`recovery_summary_vetoed`). A recovery session therefore cannot shrink its context, and a task that reaches the context limit fails. Tree navigation without a summary still works. The original pool keeps Pi’s compaction and summaries.
- After any response reports a nonzero cost, usage is marked invalid and every later recovery turn is blocked in routed, pinned and manual modes (`recovery_nonzero_usage`). That cost has already been incurred when it is detected.
- B’s `medium` effort is enforced in Pi state and by the pin guard, but it is **not transmitted** to NVIDIA. The Lightning catalog entry sets `supportsReasoningEffort: false` and defines no thinking format or budget field, so Pi’s adapter sends no reasoning parameter and the provider uses its default. OpenRouter receives `reasoning.effort: medium` through its thinking-level map.
- Recovery pacing is a local 5,000 ms per provider, not a published quota. Unknown cache TTL stays cold unless `ROUTER_OPENROUTER_CACHE_TTL_MS` or `ROUTER_NVIDIA_CACHE_TTL_MS` is set as an explicit assumption.
- The endpoint restriction is the router’s validation only. Harbor’s public network policy does not restrict egress.

## Commands

Offline preflight (no provider request):

```bash
ROUTER_MODEL_POOL=recovery python3 -B scripts/provider-preflight.py --require-credentials
```

Live commands need separate authorization and a new run ID. Results go to `artifacts/recovery-v2/<kind>/<run-id>`, which the runner refuses to overwrite:

```bash
ROUTER_MODEL_POOL=recovery ROUTER_ALLOW_LIVE_SMOKE=1 ROUTER_RUN_ID=smoke-YYYYMMDD-NN \
  bash scripts/run-benchmarks.sh smoke

ROUTER_MODEL_POOL=recovery ROUTER_ALLOW_OFFICIAL=1 ROUTER_ALLOW_RECOVERY_DIAGNOSTIC=1 \
  ROUTER_RUN_ID=diagnostic-YYYYMMDD-NN bash scripts/run-benchmarks.sh diagnostic

python3 -B scripts/audit-results.py \
  --jobs artifacts/recovery-v2/recovery_diagnostic/diagnostic-YYYYMMDD-NN --allow-partial --summary
```

`ROUTER_ALLOW_OFFICIAL=1` here only grants access to the held-out tasks. The reporter labels the run “recovery diagnostic (not official evaluation)”.

## Historical recovery records

**First recovery experiment (`9c8d5b7`).** These figures are as originally recorded in `evidence/recovery-smoke/`, using GLM as the economy model and an earlier router.

| Configuration | Reward | Calls | Switches | Reported cost | Runtime |
|---|---:|---:|---:|---:|---:|
| A | 1 | 6 | 0 | $0 | 31s |
| B | 1 | 4 | 0 | $0 | 203s |
| Best | 1 | 6 | 0 | $0 | 30s |

At that commit, 55 unit tests and the TypeScript check passed. Best recommended the economy model on calls 4–6 and stayed because both registry prices were zero.

**GLM-to-Lightning revision (`dc37616`).**
- In `smoke-20261212-03`, OpenRouter A passed with reward 1 in 40.33 s. GLM B got one successful call, then an NVIDIA connection error (`UND_ERR_SOCKET`), and ended with reward 0 after an `AgentTimeoutError` (300 s). Best did not run.
  - The source hashes match `972da4f`.
  - The sanitized job results, rewards, router traces and provider error are preserved in [evidence/recovery-glm-smoke-20261212-03/](evidence/recovery-glm-smoke-20261212-03/SOURCE.md).
- Lightning was then checked with standalone API probes. Their outputs were not preserved, so no timing or result from them is claimed. Lightning's evidence is the `smoke-20261212-04` run above.
- Historical GLM evidence is unchanged.
