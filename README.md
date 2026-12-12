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

## Final evaluation and reproducibility

Pinned agent: Pi 1.8.0 (`@earendil-works/pi-coding-agent`). Benchmark runner: Harbor 0.28.0. Install project dependencies with `npm ci`; run the test suite with `npm test`. The Pi runtime tests intercept Fetch and do not use provider accounts. The official runner requires Docker, Harbor, the architecture-specific Pi runtime archives in `.local-runtime/`, and authorized Gemini/Groq API keys supplied through the environment. Never commit credentials.

The runner selects the five tasks listed in `HELDOUT.md` and runs A, B, and Best separately. The historical evaluation used commit `000e4fe5d8db9a78ec4ca31dc03d1608aba4758c`. The working version uses the operating modes described in POLICY.md.

Load the interactive extension with `pi --extension "$PWD/extensions/router.ts"`. Use `/route` for status, `/route off` to restore the last manual model and effort, and `/route on` to resume routing. See `DESIGN.md`, `POLICY.md`, `KNOWN_GAPS.md`, `FAILURES.md`, `CLAIMS.md`, `PREDICTIONS.md` and `MEMO.md`.

Credits: Pi provides the agent harness; Harbor and SWE-rebench provide evaluation infrastructure and tasks. The project adds the routing extension, policy, engines, economics, state and observability logic.

## Evaluation provenance

- Evaluated implementation: 000e4fe5d8db9a78ec4ca31dc03d1608aba4758c
- Original evidence checkpoint: e696aee
- Supplementary recovery implementation: 9c8d5b7

The historical runs used the frozen implementation above. The current working version includes runtime controls documented in POLICY.md.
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

The official model pool is Google Gemini 3.5 Flash and Groq GPT-OSS 20B. Supply `GEMINI_API_KEY` and `GROQ_API_KEY` through the environment for an authorized live run. Offline checks and intercepted transport do not need real credentials.

See [READINESS.md](READINESS.md) for offline preflight, controlled smoke, separately authorized live smoke and held-out commands, and stop conditions. The runner requires an explicit authorization flag and a new results folder. See [POLICY.md](POLICY.md) for operating modes and optional TTL assumptions. Use `/route status` for the current selection, recent decision, budget and receipt fields.

### Prediction assessment

See [PREDICTION_REVIEW.md](PREDICTION_REVIEW.md) for adjudication, partial Brier coverage and the unresolved outcomes. See [RUBRIC_AUDIT.md](RUBRIC_AUDIT.md) for the submission evidence map.

## Evidence navigation
Evaluated implementation: `000e4fe5d8db9a78ec4ca31dc03d1608aba4758c`. Raw official traces remain in `traces/A`, `traces/B`, `traces/Best`; joined Best decision/outcome records are in `traces/decisions`. Recompute metrics with `python3 scripts/audit-results.py`. The recovery branch is supplementary and is not the evaluated implementation.
