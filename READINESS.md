# Provider and benchmark readiness

The official pool remains Google `gemini-3.5-flash` and Groq `openai/gpt-oss-20b`. The runner uses Pi **1.8.0**, Harbor **0.28.0**, identical held-out IDs, medium initial effort, and a cache-warming veto in every arm. A and B pin their respective model and effort. Best starts on the A model and uses the rules engine. These compare complete operating modes. Best also applies routed pacing, deadline, budget and tool restrictions.

The installed Pi and Harbor versions and the ELF architectures of both local runtime archives were verified offline. Earlier local verification of Harbor’s flag builder showed that the configured medium reasoning effort becomes `--thinking medium` alongside the router extension flag. End-to-end execution of the current Harbor configuration remains unverified. The archives have not been booted in containers during this implementation. Credential presence is checked by name, without displaying values. Local catalog entries and registry rates cannot establish remote model access, available quota or invoice prices. Frozen registry rates imply 8.82× uncached input, 25× output and 1.67× cache-read price ratios. A paid price ratio and a rubric-specified pricing basis remain unverified. The recovery experiment used different zero-priced entries and is excluded.

Frozen Google A and Best sessions contained ten 429 quota errors in the preserved local Pi logs. Groq B has three 413 token-limit errors and one tool-argument JSON parse error. The pyinfra B agent timeout is a separate event. Time-based pacing cannot make an oversized input fit a provider limit or recover global quota. Under the current 15-second deadline and 5-second response reserve, a provider with a long remaining cooldown will be rejected or an eligible alternative selected. The controlled tests do not predict live quota or latency.

## Commands

From the repository root, run the following offline checks:

```bash
npm ci
npm run typecheck
npm test
python3 -B scripts/test_audit_results.py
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

A **held-out run** requires separate explicit authorization, an eligible quota and pricing basis, and a disclosed rerun protocol. No official execution occurred during implementation:

```bash
ROUTER_ALLOW_OFFICIAL=1 ROUTER_RUN_ID=heldout-YYYYMMDD-01 CONCURRENCY=1 bash scripts/run-benchmarks.sh all
python3 -B scripts/audit-results.py --jobs artifacts/reruns/heldout-YYYYMMDD-01 --verify > /tmp/heldout-YYYYMMDD-01.json
python3 -B scripts/audit-results.py --jobs artifacts/reruns/heldout-YYYYMMDD-01 --verify --summary
```

Replace the example run ID with a new ID. The runner protects the frozen directories and saves source hashes in the new jobs directory. Arm checks stop the sequence on exceptions, provider errors, policy blocks, missing receipts, or invalid trial artifacts. Stop on authentication, quota or request-size failures even when a reward exists. Inspect request context and provider limits before any retry. The command does not change providers or silently retry failed Harbor jobs. Use `--allow-partial` for a separately labelled diagnostic report after an interrupted run.

To independently verify the original frozen evaluation, rerun `python3 -B scripts/audit-results.py --verify --summary` without `--jobs`. The full JSON includes the per-task matrix, raw decision/outcome joins and coverage. Keep it separate from future reports. A payload handoff does not confirm network transmission, and Pi-reported spend does not establish invoice cost.
