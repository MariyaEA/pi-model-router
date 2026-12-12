# Known gaps

- Official evaluation outcomes and complete trace coverage must be verified after execution.
- Cache TTL is conservative and not provider-calibrated; registry-derived costs are not billed invoices.
- Cross-provider tool compatibility is not established for every task.
- Protected-path detection is heuristic; the budget guard is based on estimated future usage.
- Latency target is not a hard enforced limit; pacing is session-local and quota failures remain possible.
- Fresh-subtask session lifecycle and compaction behavior require additional integration validation.
- Fingerprints do not prove semantic context preservation.
- Core tests do not establish full extension type safety or integration correctness.
- Baseline B retains protected-tool enforcement, which can confound comparison.
- Five held-out tasks cannot establish broad generalization.
- Offline runtime extraction and architecture compatibility depend on the environment; extraction into /usr/local may affect existing tools.
- Public Harbor network policy ignores run-specific host allowlists; do not claim restricted egress.
- `/route off` does not automatically restore the original model.
- Previous smoke evidence predates the final freeze; it is not proof of final-build behavior.

## Final evaluation update

All 15 official trials and traces were collected. All rewards were zero; one B trial timed out without a receipt. Best never switched. No independent invoice reconciliation or successful held-out cost calibration is available. Prediction mechanisms remain incompletely verified across tuning and held-out runs. Registry input and output price ratios are 8.82 and 25 respectively; actual paid price ratios are unverified.

## Recovery limitations

Alternative providers passed independent smoke tests but
have zero registry prices. The required price ratio is
not established. No official rerun was performed with
these providers. Recovery code is isolated at commit 9c8d5b7.
