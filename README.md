# TRP2 Week 1: The Routed Harness

A Pi plugin that routes each LLM call and each sub-task to a model and a reasoning effort,
under a policy file, with traces you can read and a switch to turn it off.

## What is here

| Path | What it is |
|---|---|
| `PREDICTIONS.md` | Probabilities for each scenario, committed at the interim and not edited after |
| `interim/world/` | The Sim Hours world and the three scenarios, as loaded with Import & check |
| `interim/SOURCES.md` | Each scenario's mechanism and where it comes from |
| `interim/ADMISSION.md` | Admission results with dates |
| `interim/PLAYS.md` | My play and a baseline agent's play of each scenario |

## World: Copperline

Copperline is a fictional payments company whose engineers run Pi with a routing plugin. Its
three scenarios are failures a routing plugin can cause:

1. **Pinned by nobody** (my plugin): engine output gets past the payments floor.
2. **The cheap tier got expensive** (Pi or the provider): cached tokens are read from the wrong
   field, so the cheap tier looks three times dearer than it is.
3. **Savings that did not bill** (my plugin): a stale price sheet makes the switch-cost estimates
   drift from the bill.

The routing plugin is implemented in `extensions/` and `src/`.

## Setup and submission facts

| Item | Value |
|---|---|
| Pi | `@earendil-works/pi-coding-agent` **1.8.0**, pinned exactly in `package.json` and `package-lock.json` |
| Harbor | **0.28.0** (`uv tool install harbor==0.28.0`) |
| Harbor agent adapter | `benchmarks.harbor_adapter:RoutedPi`, a subclass of Harbor's installed Pi agent that extracts the pinned Pi runtime and loads `/router/extensions/router.ts` |
| Decision engines | `rules` (default) and `adaptive`. Both are deterministic, non-LLM engines written for this project. **Jev was not used.** |
| Policy | Version 2.6.0, in `src/policy/config.ts` and `src/model-pools.json` ([POLICY.md](POLICY.md)). The frozen results used 1.0.0. |

**Install pinned Pi and run the plugin (tested):**

```bash
npm ci && node_modules/.bin/pi --extension "$PWD/extensions/router.ts"
```

- `npm ci` installs Pi 1.8.0 exactly as the lockfile pins it.
- `--extension` is how the plugin was loaded in every test and Harbor run.
- **Install as a Pi package (tested offline):** from the project where Pi should use the router, run

  ```bash
  /path/to/pi-model-router/node_modules/.bin/pi install /path/to/pi-model-router -l
  ```

  This records the repository in that project's `.pi/settings.json`, and Pi discovers `extensions/router.ts` by convention. Pi loads project packages only after project trust is granted (`--approve`, or the interactive prompt).
- **How it was tested:** in an empty project with an isolated `HOME`, `PI_CODING_AGENT_DIR`, `PI_OFFLINE=1` and no provider credentials, `pi install … -l` exited 0. `pi list --approve` listed the package. `pi --approve --no-session -p "/route"` loaded the router, which wrote `session_start`, `route_command` and `receipt` with 0 model calls ([evidence/controlled/pi-install-load.jsonl](evidence/controlled/pi-install-load.jsonl)).

**Run a configuration through Harbor:**

```bash
ROUTER_ALLOW_OFFICIAL=1 ROUTER_RUN_ID=heldout-YYYYMMDD-01 bash scripts/run-benchmarks.sh Best
```

- Valid configurations are `A`, `B`, `Best` and `all`.
- The runner always runs the fixed held-out list in `benchmarks/heldout.json`, which must match [HELDOUT.md](HELDOUT.md), or the repository smoke task (`smoke`), or the recovery `diagnostic`.

**Run a configuration through Harbor on any list of task IDs:**

```bash
# From the repository root, after "Prepare Pi runtimes" below (needs .local-runtime/),
# with GEMINI_API_KEY and GROQ_API_KEY exported. Pick ONE arm block.
export PYTHONPATH="$PWD" ROUTER_ENGINE=rules ROUTER_MODEL_POOL=original
export ROUTER_MODE=routed; unset ROUTER_PIN_MODEL ROUTER_PIN_EFFORT; MODEL=google/gemini-3.5-flash   # Best
# export ROUTER_MODE=pinned ROUTER_PIN_MODEL=google/gemini-3.5-flash ROUTER_PIN_EFFORT=medium; MODEL=google/gemini-3.5-flash   # A
# export ROUTER_MODE=pinned ROUTER_PIN_MODEL=groq/openai/gpt-oss-20b ROUTER_PIN_EFFORT=medium; MODEL=groq/openai/gpt-oss-20b   # B
MOUNTS=$(python3 -c 'import json,os; print(json.dumps([{"type":"bind","source":os.getcwd()+"/"+s,"target":"/router/"+t,"read_only":True} for s,t in [("src","src"),("extensions","extensions"),("package.json","package.json"),(".local-runtime","runtime")]]))')
harbor run -a benchmarks.harbor_adapter:RoutedPi --ak version=1.8.0 --ak reasoning_effort=medium \
  --mounts "$MOUNTS" --artifact /tmp/router-trace.jsonl \
  --allow-agent-host generativelanguage.googleapis.com --allow-agent-host api.groq.com \
  --max-retries 0 --skip-credential-checks \
  -m "$MODEL" -d swe-rebench/swe-rebench-leaderboard \
  -i swe-rebench/copier-org__copier-2646 -i swe-rebench/olofk__fusesoc-776_interface \
  --job-name custom-best --jobs-dir artifacts/custom/RUN-ID -n 1
```

- Add one `-i swe-rebench/<task-id>` per task.
- The arguments are the ones `scripts/run-benchmarks.sh` passes (`COMMON` and `run_config`). The mounts one-liner prints the same JSON as the runner's, which was compared byte for byte.
- Every flag was checked against `harbor run --help` from the installed Harbor 0.28.0. `-i/--include-task-name` takes a list.
- **Offline validation:** Harbor 0.28.0 parsed these options with `--print-config`. The local-task variant selected all five cached task IDs and passed `--dry-run`. The live standalone command was not executed. [Validation evidence](READINESS.md#harbor-offline-validation).
- Unlike the runner, it writes no provenance file and does not run `scripts/check-harbor-arm.py`. Run `python3 -B scripts/check-harbor-arm.py artifacts/custom/RUN-ID/custom-best <number of tasks>` afterwards. With exactly 5 tasks, the checker also requires them to be the held-out IDs.
- The runner enforces an authorization flag and a new run ID. Only execute the standalone live command after obtaining authorization and choosing a new run directory ([READINESS.md](READINESS.md)).

**Controls:**

- `/route` (or `/route status`) explains up to the latest five decisions in plain words. For each it gives the model chosen and why, any policy rule applied, and the estimated stay and alternative costs, labelled as estimates. It also says whether policy permitted a switch and what the call's usage cost was. It then shows the receipt: model mix, reported cost, cache hit rate, budget and the pinned-A figure, labelled "ESTIMATE — counterfactual, not measured spend or verified savings". The same text is written to the `route_command` trace.
- After a run settles, Pi’s interactive UI automatically shows one receipt summary, cumulative for the session. Print, JSON and RPC modes emit no automatic receipt text. At shutdown the existing JSONL receipt is still written to the configured `ROUTER_TRACE` path (default `/tmp/router-trace.jsonl`). Inspect the `receipt` record there, or use `/route status` while the interactive session is open. [Receipt lifecycle test](tests/integration/pi-runtime.test.ts#L199)
- `/route off` restores the engineer's last model and effort and stops routing.
- `/route on` resumes routing.
- `/route-subtask` starts a fresh sub-task from a written spec.

**Credits and code reuse:**

- **What this project uses and did not write:** Pi provides the agent harness and extension API; Harbor provides evaluation infrastructure; SWE-rebench provides the tasks.
- **Fork status:** no Pi, Harbor or third-party source is forked or vendored, and every file in `extensions/`, `src/`, `benchmarks/`, `scripts/` and `tests/` was written for this project. `benchmarks/harbor_adapter.py` subclasses Harbor's `harbor.agents.installed.pi.Pi`, and the tests drive Pi's public SDK.
- **Development tooling:** the code was developed with AI coding assistants.

## Evaluation provenance

| What | Commit | Evidence | Status |
|---|---|---|---|
| Original evaluated implementation | `000e4fe5d8db9a78ec4ca31dc03d1608aba4758c` (evidence checkpoint `e696aee`) | `runs/`, `traces/`, [RESULTS.md](RESULTS.md) | The only official held-out evaluation |
| Current improved implementation | Policy 2.6.0, the submission commit | Controlled Pi tests in `tests/`, controlled real-Pi evidence in `evidence/controlled/`, and the offline replay in `evidence/replay/` | Not evaluated on held-out tasks; the replay is a counterfactual |
| Historical recovery experiment | `9c8d5b7` | `evidence/recovery-smoke/` | Smoke only, GLM economy model |
| Original-pool smoke after the freeze | `smoke-20261212-02`; source hashes match `198d3ee` | `evidence/original-pool-smoke-20261212-02/` | A only, reward 0 after a Gemini 429 |
| Recovery GLM smoke | `smoke-20261212-03`; source hashes match `972da4f` | `evidence/recovery-glm-smoke-20261212-03/` | A reward 1; B reward 0 after a timeout; Best not run |
| Latest successful recovery smoke | `smoke-20261212-04` at `dc37616` | `evidence/recovery-lightning-smoke/` | A, B, Best reward 1 on the smoke task; zero-priced pool |
| Incomplete recovery diagnostic | `diagnostic-20261212-01` at `1b52dc6` | `evidence/recovery-lightning-diagnostic/A/` | Arm A only, 0/5, stopped by OpenRouter quota; B and Best not run |

Recovery runs are diagnostics, not official results, and they do not show original-pool readiness. See [RECOVERY.md](RECOVERY.md).

### Final deliverables

- DESIGN.md: architecture and routing economics
- POLICY.md: independent routing constraints
- RESULTS.md: official frozen benchmark outcomes (original pool only)
- RECOVERY.md: recovery smoke and diagnostic runs (not official)
- READINESS.md: preflight, run commands and stop conditions
- PREDICTION_REVIEW.md and RUBRIC_AUDIT.md: prediction adjudication and the map from rubric to evidence
- HELDOUT.md: the shared held-out task IDs, unchanged
- runs/: structured evaluation evidence
- traces/: original routing traces
- FAILURES.md: observed failure mechanisms
- CLAIMS.md: evidence-calibrated conclusions
- KNOWN_GAPS.md: limitations
- MEMO.md: adoption recommendation

## Reproducing the evaluation

### Environment used

- macOS ARM64 host
- Node.js 26.0.0
- npm 11.12.1
- Python 3.12.16
- Docker 29.6.1
- Harbor 0.28.0
- Pi coding agent 1.8.0

### Install and validate

    npm ci
    npm run typecheck
    npm test                                   # includes the offline replay (tests/replay)
    python3 -B -m unittest discover -s scripts -p 'test_*.py'
    python3 -B scripts/audit-results.py --verify --summary
    python3 -B scripts/audit-results.py --check-results RESULTS.md   # RESULTS table == audit output
    python3 -B scripts/switch-evidence.py      # historical calls 4/5 and break-evens
    python3 -B scripts/score-predictions.py
    bash scripts/check-design-pages.sh         # needs pandoc and Google Chrome
    uv tool install harbor==0.28.0

### Prepare Pi runtimes

```bash
for arch in arm64 amd64; do
  docker build --platform linux/$arch -t trp2-pi:1.8.0-$arch - <<'DOCKER'
FROM node:24-bookworm-slim
RUN npm install -g --ignore-scripts @earendil-works/pi-coding-agent@1.8.0
DOCKER
done
```

```bash
mkdir -p .local-runtime

    docker run --rm --platform linux/arm64 \
      trp2-pi:1.8.0-arm64 \
      tar -czf - -C /usr/local bin/node bin/npm bin/npx bin/pi lib/node_modules \
      > .local-runtime/pi-runtime-aarch64.tar.gz

    docker run --rm --platform linux/amd64 \
      trp2-pi:1.8.0-amd64 \
      tar -czf - -C /usr/local bin/node bin/npm bin/npx bin/pi lib/node_modules \
      > .local-runtime/pi-runtime-x86_64.tar.gz

    gzip -t .local-runtime/pi-runtime-aarch64.tar.gz
    gzip -t .local-runtime/pi-runtime-x86_64.tar.gz
```

### Provider configuration and execution

The official model pool is Google Gemini 3.5 Flash and Groq GPT-OSS 20B. Supply `GEMINI_API_KEY` and `GROQ_API_KEY` through the environment for an authorized live run. The recovery pool (`ROUTER_MODEL_POOL=recovery`) uses `OPENROUTER_API_KEY` and `NVIDIA_API_KEY` and is for diagnostics only. Offline checks and intercepted transport do not need real credentials.

See [READINESS.md](READINESS.md) for offline preflight, controlled smoke, separately authorized live smoke and held-out commands, and stop conditions. The runner requires an explicit authorization flag and a new results folder. See [POLICY.md](POLICY.md) for operating modes and optional TTL assumptions. Use `/route status` for the current selection, recent decision, budget and receipt fields.

### Prediction assessment

See [PREDICTION_REVIEW.md](PREDICTION_REVIEW.md) for the adjudication.

- **Committed definition:** P1=0, P2=0 and P3=1, for a Brier score of 0.1104667.
- **Evidence-coverage reading:** P1 and P2 are unresolved, and the resolved-subset Brier is 0.2025.

See [RUBRIC_AUDIT.md](RUBRIC_AUDIT.md) for the rubric crosswalk and [SWITCH_ECONOMICS.md](SWITCH_ECONOMICS.md) for the forecast reconciliation.

## Ownership findings

Each finding is something observed in this project's own runs or in the pinned source, together with what it means for the router and what was done about it.

1. **Harbor's public network policy ignores the agent host allowlist.**
   - **Evidence:** Harbor 0.28.0 logged "Run-specific allowlist host(s) … are ignored because the effective network policy is public" ([evidence/original-pool-smoke-20261212-02/A/harbor-network-policy-warning.txt](evidence/original-pool-smoke-20261212-02/A/harbor-network-policy-warning.txt)). The frozen `runs/*/*/result.json` files carry the same `extra_allowed_hosts`.
   - **Implication:** containers were not network-restricted, so endpoint restriction rests only on router validation.
   - **Response:** the router checks the endpoint and model on every recovery request (`recoveryRegistryIsSafe`, `recovery_request_mismatch`). Restricted egress is not claimed ([KNOWN_GAPS.md](KNOWN_GAPS.md)).
2. **Pi's compaction and tree summaries bypass `before_provider_request`.**
   - **Evidence:** Pi 1.8.0 `compaction.js` calls `completeSimple` without the payload hook. This is covered by "vetoes recovery compaction before its summary request" and the compaction tests in `tests/integration/pi-runtime.test.ts`.
   - **Implication:** router pacing, the deadline and the recovery price guard can't reach summary requests.
   - **Response:** in the original pool, summary cost is counted once from Pi's entries. In the recovery pool, summaries are vetoed (`vetoRecoverySummary`), so long recovery tasks fail at the context limit.
3. **Pi's Google adapter hands an already-aborted signal to `fetch`.**
   - **Evidence:** `pi-runtime.test.ts` "passes Google's pre-aborted Fetch call through Node without invoking its dispatcher".
   - **Implication:** Groq stops before `fetch`, but Google reaches it. Node rejects the request before any dispatcher runs, so a blocked request is not sent.
   - **Response:** the router counts the payload handoff as an attempt for pacing, and does not claim network-level dispatch confirmation.
4. **OpenRouter's quota count differs from the router's.**
   - **Evidence:** the preserved traces from 2026-12-12 show 57 successful OpenRouter responses before and around the first `free-models-per-day` 429, whose headers report a limit of 50 ([READINESS.md](READINESS.md#openrouter-quota)).
   - **Implication:** the remaining allowance can't be predicted from router logs.
   - **Response:** the arm checker stops on the first `provider_failure`, and the diagnostic was stopped before B and Best rather than scored.
5. **A Gemini free-tier quota error can name a different model.**
   - **Evidence:** in `smoke-20261212-02`, the request named `gemini-3.5-flash`, but the 429's quota dimension named `gemini-3.6-flash` ([evidence/original-pool-smoke-20261212-02/](evidence/original-pool-smoke-20261212-02/SOURCE.md)).
   - **Implication:** quota attribution can't rely on the model named in the request.
   - **Response:** the router records the provider error verbatim, and the arm checker stops the sequence on it. Pi's own automatic retries still run (three per call in the diagnostic).

## Evidence navigation

- **Official frozen evaluation (`000e4fe`):**
  - raw trial artifacts are in `runs/`;
  - raw router traces are in `traces/A`, `traces/B` and `traces/Best`;
  - joined Best decision and outcome records are in `traces/decisions/`, with a reader's note in [traces/README.md](traces/README.md) on the 1.0.0 switch-estimate defect and the unlabelled frozen receipts;
  - recompute with `python3 -B scripts/audit-results.py --verify --summary`.
- **Tuning and smoke evidence before the freeze:** `evidence/smoke/`, `evidence/harbor-smoke/` (including the historical switch reconciled by `python3 -B scripts/switch-evidence.py`) and `evidence/preflight/`.
- **Recovery evidence:**
  - `evidence/recovery-smoke/` holds the historical recovery smoke;
  - `evidence/recovery-lightning-smoke/` holds the latest smoke;
  - `evidence/recovery-lightning-diagnostic/A/` holds the incomplete diagnostic;
  - `evidence/recovery-glm-smoke-20261212-03/` holds the GLM smoke.
- **Original-pool smoke after the freeze:** `evidence/original-pool-smoke-20261212-02/`.
- **Current implementation (policy 2.6.0), offline only:**
  - controlled real-Pi evidence: `evidence/controlled/` (switch loss, `/route`, sub-task handoff, `pi install` load);
  - offline replays: `evidence/replay/` (the five frozen Best decisions, and the tuning calls through today's forecaster). Regenerate with `REPLAY_WRITE=1 npx vitest run tests/replay`.
- **Provider documentation:** [evidence/provider-documentation-2026-12-12.md](evidence/provider-documentation-2026-12-12.md) holds cache-lifetime and price quotes with URLs and the access date.
- **Predictions:** [PREDICTIONS.md](PREDICTIONS.md) holds the originals, unchanged. [prediction-adjudication.json](prediction-adjudication.json) records outcomes, and `python3 -B scripts/score-predictions.py` computes the scores.
- **Run outputs:** new runs write to `artifacts/reruns/<id>` (original pool) or `artifacts/recovery-v2/<kind>/<id>` (recovery). `artifacts/` is gitignored, so evidence that should be preserved is copied into `evidence/`.
