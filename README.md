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

The plugin itself (policy file, engines, traces, `/route`) is added for the final submission.

## Final evaluation and reproducibility

Pinned agent: Pi 1.8.0 (`@earendil-works/pi-coding-agent`). Benchmark runner: Harbor 0.28.0. Install project dependencies with `npm ci`; run core tests with `npm test`. The official runner requires Docker, Harbor, the architecture-specific Pi runtime archives in `.local-runtime/`, and authorized Gemini/Groq API keys supplied through the environment. Never commit credentials.

Run `CONCURRENCY=1 bash scripts/run-benchmarks.sh all` from the repository root after preparing the runtime archives and official images. The runner selects the five tasks listed in `HELDOUT.md`. A, B and Best are evaluated separately. `artifacts/evaluated-commit.txt` records the frozen implementation commit if the freeze procedure completed.

Interactive extension: `pi --extension "$PWD/extensions/router.ts"`. `/route` displays routing information; `/route off` disables automatic routing. See `DESIGN.md`, `POLICY.md`, `KNOWN_GAPS.md`, `FAILURES.md`, `CLAIMS.md`, `PREDICTIONS.md` and `MEMO.md`.

Credits: Pi provides the agent harness; Harbor and SWE-rebench provide evaluation infrastructure and tasks. The project adds the routing extension, policy, engines, economics, state and observability logic. Review original setup instructions and credits above for completeness.

## Evaluation provenance

- Evaluated implementation: 000e4fe5d8db9a78ec4ca31dc03d1608aba4758c
- Original evidence checkpoint: e696aee
- Supplementary recovery implementation: 9c8d5b7

The official implementation remains unchanged.
Recovery results are documented in RECOVERY.md.

### Final deliverables

- DESIGN.md: architecture and routing economics
- POLICY.md: independent routing constraints
- RESULTS.md: official benchmark outcomes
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
    npm test
    npm run typecheck
    uv tool install harbor==0.28.0

### Prepare Pi runtimes

    for arch in arm64 amd64; do
        docker build --platform linux/$arch \
          -t trp2-pi:1.8.0-$arch - <<'DOCKER'
    FROM node:24-bookworm-slim
    RUN npm install -g --ignore-scripts @earendil-works/pi-coding-agent@1.8.0
DOCKER
    done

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

### Provider credentials

Set GEMINI_API_KEY and GROQ_API_KEY securely in the
environment. Never commit credentials.

### Official benchmark command

    CONCURRENCY=1 bash scripts/run-benchmarks.sh all

The command requires working provider access, sufficient
quota, Docker image availability and network access.

The original evaluation encountered provider failures
and one timeout. All 15 recorded outcomes had zero reward.
Reproduction is therefore dependent on provider availability.

### Prediction assessment

See PREDICTION_REVIEW.md for the conditional Brier score,
trace references and unresolved causal outcomes.

## Evidence navigation
Evaluated implementation: `000e4fe5d8db9a78ec4ca31dc03d1608aba4758c`. Raw official traces remain in `traces/A`, `traces/B`, `traces/Best`; joined Best decision/outcome records are in `traces/decisions`. Recompute metrics with `python3 scripts/audit-results.py`. The recovery branch is supplementary and is not the evaluated implementation.
