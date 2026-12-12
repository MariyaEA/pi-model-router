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
