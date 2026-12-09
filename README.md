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
