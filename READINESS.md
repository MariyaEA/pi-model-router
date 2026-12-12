# Provider and benchmark readiness

The official pool remains Google `gemini-3.5-flash` and Groq `openai/gpt-oss-20b`. The runner uses Pi **1.8.0**, Harbor **0.28.0**, identical held-out IDs, medium initial effort, and a cache-warming veto in every arm. A and B pin their respective model and effort. Best starts on the A model and uses the rules engine. These compare complete operating modes. Best also applies routed pacing, deadline, budget and tool restrictions.

The installed Pi and Harbor versions and the ELF architectures of both local runtime archives were verified offline.

**Historical runtime evidence:**
- The recovery smoke `smoke-20261212-04` (code `dc37616`, see [RECOVERY.md](RECOVERY.md)) was an end-to-end run of the earlier Harbor configuration. It predates Pi-owned OpenRouter routing and policy 2.6.0. In all three arms, Harbor 0.28.0 extracted the archived Pi 1.8.0 runtime in a container and loaded `/router/extensions/router.ts`. Each Pi command line carried `--thinking medium`.
- That run used the recovery pool only. The post-freeze attempt on the original pool is smoke `smoke-20261212-02`, preserved in [evidence/original-pool-smoke-20261212-02/](evidence/original-pool-smoke-20261212-02/SOURCE.md). Its source hashes match `198d3ee`. It ran the runtime and router, but its single Gemini call returned HTTP 429 (free-tier daily limit of 20 requests per model). **Original-pool end-to-end success with the current code remains unverified.** Credential presence is checked by name, without displaying values. Local catalog entries and registry rates cannot establish remote model access, available quota or invoice prices. Frozen registry rates imply frontier/economy ratios of **8.82× uncached input**, **25× output**, and **1.67× cache reads**. Google Cloud’s global Gemini 3.5 Flash rates corroborate the pinned Gemini numbers on a different service. The harness uses the Gemini Developer API, whose actual charges and frozen billing tier remain unverified. The brief requires a 3× per-token spread without specifying a token category. [Google Cloud pricing](https://cloud.google.com/model-garden/pricing) The recovery pool uses different zero-priced entries and supplies no price-ratio evidence.

The frozen traces record provider failures (A 5, B 4, Best 5) as `stopReason: error` without an HTTP status, so no status code is claimed for them. The pyinfra B agent timeout is a separate event. Time-based pacing cannot make an oversized input fit a provider limit or recover global quota. Under the current 15-second deadline and 5-second response reserve, a provider with a long remaining cooldown will be rejected or an eligible alternative selected. The controlled tests do not predict live quota or latency.

## Commands

From the repository root, run the following offline checks:

```bash
npm ci
npm run typecheck
npm test
python3 -B -m unittest discover -s scripts -p 'test_*.py'
python3 -B scripts/provider-preflight.py
python3 -B scripts/audit-results.py --verify --summary
python3 -B scripts/score-predictions.py
python3 -B scripts/switch-evidence.py
bash -n scripts/run-benchmarks.sh
git diff --check
```

For a **zero-cost provider preflight**, use the local catalog checks and intercepted-transport smoke. These send no external provider requests:

```bash
python3 -B scripts/provider-preflight.py --require-credentials
npm test -- tests/integration/pi-runtime.test.ts
```

Stop if a credential is absent, the catalog or version check fails, Docker/runtime support is unavailable, or controlled requests fail. Presence does not imply a valid or funded credential. Verify free quota and enabled model IDs in the provider accounts before any separately authorized live send.

A **live non-held-out Harbor smoke** requires explicit authorization and verified free quota. After preflight, the following runs only the repository’s smoke task on the existing pool. Proceed to a later arm only when the previous arm has complete artifacts and no observed provider/policy failure:

```bash
ROUTER_ALLOW_LIVE_SMOKE=1 ROUTER_RUN_ID=smoke-YYYYMMDD-01 bash scripts/run-benchmarks.sh smoke
```

A **held-out run** requires separate explicit authorization, an eligible quota and pricing basis, and a disclosed rerun protocol. No official held-out run of the current code on the original pool has occurred:

```bash
ROUTER_ALLOW_OFFICIAL=1 ROUTER_RUN_ID=heldout-YYYYMMDD-01 CONCURRENCY=1 bash scripts/run-benchmarks.sh all
python3 -B scripts/audit-results.py --jobs artifacts/reruns/heldout-YYYYMMDD-01 --verify > /tmp/heldout-YYYYMMDD-01.json
python3 -B scripts/audit-results.py --jobs artifacts/reruns/heldout-YYYYMMDD-01 --verify --summary
```

Replace the example run ID with a new ID. The runner protects the frozen directories and saves source hashes in the new jobs directory. Arm checks stop the sequence on exceptions, provider errors, policy blocks, missing receipts, or invalid trial artifacts. Stop on authentication, quota or request-size failures even when a reward exists. Inspect request context and provider limits before any retry. The command does not change providers or silently retry failed Harbor jobs. Use `--allow-partial` for a separately labelled diagnostic report after an interrupted run.

To independently verify the original frozen evaluation, rerun `python3 -B scripts/audit-results.py --verify --summary` without `--jobs`. The full JSON includes the per-task matrix, raw decision/outcome joins and coverage. Keep it separate from future reports. A payload handoff does not confirm network transmission, and Pi-reported spend does not establish invoice cost.

## Harbor offline validation

Harbor 0.28.0 accepted the README’s Best command with `--print-config` and showed both sample include filters, `RoutedPi`, Pi 1.8.0, medium effort, the trace artifact and four read-only router mounts. A second invocation replaced the dataset and filters with `-p "$local_tasks"`, a temporary directory containing one symlink per manifest ID to its cached Harbor task package. `--dry-run` returned **“Dry run OK — 5 trial(s); nothing was run.”** Both checks unset provider credentials and set `LITELLM_LOCAL_MODEL_COST_MAP=True`. The dry run used the local Docker daemon for environment preflight. [Sanitized output](evidence/controlled/harbor-offline-validation.json)

To repeat, use the Best command and mounts from the README. Append `--print-config` to inspect the registry-based configuration. For offline task validation, replace the dataset and include flags with `-p "$local_tasks" --dry-run`. The temporary directory must point to cached task directories containing their `task.toml`. Harbor's advisory LiteLLM resolver passed the model ID through unchanged. Remote dataset resolution, keys, live availability, quotas and trial execution remain untested by these checks.

## Recovery pool commands

The recovery pool is for diagnostics. It never produces an official result. The runner accepts only `smoke` and `diagnostic` with `ROUTER_MODEL_POOL=recovery`, and only `smoke`, `A`, `B`, `Best` and `all` with the original pool.

```bash
ROUTER_MODEL_POOL=recovery python3 -B scripts/provider-preflight.py --require-credentials
ROUTER_MODEL_POOL=recovery ROUTER_ALLOW_LIVE_SMOKE=1 ROUTER_RUN_ID=smoke-YYYYMMDD-NN bash scripts/run-benchmarks.sh smoke
ROUTER_MODEL_POOL=recovery ROUTER_ALLOW_OFFICIAL=1 ROUTER_ALLOW_RECOVERY_DIAGNOSTIC=1 ROUTER_RUN_ID=diagnostic-YYYYMMDD-NN bash scripts/run-benchmarks.sh diagnostic
python3 -B scripts/audit-results.py --jobs artifacts/recovery-v2/recovery_diagnostic/diagnostic-YYYYMMDD-NN --allow-partial --summary
```

### OpenRouter quota

The last diagnostic (`diagnostic-20261212-01`) received HTTP 429 "Rate limit exceeded: free-models-per-day" during arm A. The response headers said `X-RateLimit-Limit: 50` and `X-RateLimit-Remaining: 0`. The arm checker then stopped the run before B.

The preserved router traces from 2026-12-12 (UTC) record these requests. A Pi retry produces its own request event.

| Run | OpenRouter requests sent | OpenRouter successful responses | OpenRouter 429 rejections | NVIDIA requests sent |
|---|---:|---:|---:|---:|
| Recovery smoke, 09:40Z ([evidence/recovery-smoke](evidence/recovery-smoke/)) | not split by provider in this older trace format (16 requests in total) | 12 | 0 | 4 successful |
| GLM smoke `smoke-20261212-03`, 13:50Z | 6 | 6 | 0 | 3 (1 successful, 1 connection error, 1 unanswered) |
| Lightning smoke `smoke-20261212-04`, 14:05Z | 12 | 12 | 0 | 4 |
| Diagnostic `diagnostic-20261212-01` arm A, 14:12Z | 47 | 27 | 20 | 0 |

**What the counts show.** The preserved traces hold **57 successful OpenRouter responses** before and around the first 429. That is more than the advertised limit of 50. So OpenRouter's account-side count can't be the same as these router events. The difference could come from:

- how the free tier counts requests;
- when its daily window resets;
- other use of the same key outside these traces.

None of these can be checked from the repository.

**What this leaves out.**

- These figures are not quota consumption. Whether rejected requests count against the limit is not established.
- NVIDIA requests go to a different provider and do not count toward OpenRouter's limit.
- Before another diagnostic, check the remaining allowance in the OpenRouter account itself.
- OpenRouter's terms for raising the free-model allowance, for example by buying credits, were not checked here. Any purchase departs from the zero-spend premise and needs approval.
