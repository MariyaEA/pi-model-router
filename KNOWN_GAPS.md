# Known gaps

## Current runtime limits

- A timeout or a policy abort can terminate the active Pi agent run and end a headless benchmark task.
- Manual routing-off mode disables router budget enforcement. The router’s projected budget does not guarantee billed spend.
- Pi’s default compaction requests bypass the router’s provider payload hook and are outside router-owned pacing and request deadline enforcement. Available summary usage is included in task accounting. Other auxiliary requests may also fall outside the deadline boundary.
- The response window is an admission assumption. A provider can take longer, fail, or continue processing after local cancellation.
- Provider cooldown is local to the extension instance. Admission avoids waits that would consume the response window, but cannot account for other callers, provider quotas, or every adapter-internal retry. A payload handoff is counted conservatively when Pi cannot confirm dispatch.
- Manual restoration preflight can catch missing configuration before interruption. Pi does not offer an atomic restore operation. A later failure may leave routed mode active with the original work already interrupted.

- Context fingerprints compare Pi's logical state at the same boundary. Provider wire formats and model interpretation can differ. Switching and compaction reset local cache assumptions without clearing a remote provider cache.
- Runtime replacement restores the selected Pi branch only. An acknowledged child carries its opening balance forward once. There is no ledger across branches or runtimes, no reconciliation of reopened parents with later child spending, and no recovery of charges missing from Pi usage. Missing or invalid assistant or compaction usage blocks routed admission.
- Pi can replace the parent before a child initialization error is reported. Invalid or unacknowledged handoff state blocks child requests, including in manual mode. Reopen a valid parent and reissue the subtask, or start a new unrelated session. The command does not retry failed delivery.
- Handoff was tested with a real Pi 1.8.0 runtime, intercepted transport, and print-mode bindings in an SDK fixture. The shipped interactive, print/JSON, and RPC host wiring was inspected for rebinding before the delivery callback. CLI end-to-end runs and SDK hosts that omit or alter rebinding remain unverified.

## Current submission evidence gaps

- Switch economics: the adapter cache fields and controlled forecasts are tested. Official provider TTLs and invoice prices remain unknown. Usage without a durable Pi assistant, compaction, branch-summary or usage entry cannot be reconstructed, including provider-side retries or charges with no returned usage and tool-nested usage without a separate supported entry.
- Policy and context: the tests cover Pi lifecycle and observable paths. Remote cancellation, complete shell path coverage, and all SDK embedding configurations remain unverified.
- Results integrity: all original task outcomes are present. B has a missing receipt and a partial usage subtotal. The frozen traces lack effective thinking effort and network dispatch confirmation. No new successful held-out comparison exists.
- Calibrated claims: two original prediction outcomes remain unresolved. The full-set Brier score is undefined. Invoice savings and quality preservation remain unestablished.
- Explanation: a process killed before shutdown can lack a receipt. Offline provider preflight cannot confirm available quota or remote access.
- The local interim scenario rubrics are retained. The final evaluator’s full scoring text was unavailable, so [RUBRIC_AUDIT.md](RUBRIC_AUDIT.md) maps the supplied requirements without claiming a score.

## Historical evaluation limitations

The bullets and evaluation notes below describe the historical frozen submission. See POLICY.md for the current runtime controls, their verification scope, and remaining operating limits.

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
- Recovery vetoes compaction and tree summaries, so recovery sessions cannot reduce context and fail at the context limit. B’s `medium` effort is not transmitted to NVIDIA. Equal zero recovery tariffs prevent cost-driven downgrades; only mandatory escalation (P02 or economy-to-frontier) and latency-fallback switches remain.
- Previous smoke evidence predates the final freeze; it is not proof of final-build behavior.

## Final evaluation update

All 15 official trials and traces were collected. All rewards were zero; one B trial timed out without a receipt. Best never switched. No independent invoice reconciliation or successful held-out cost calibration is available. Prediction mechanisms remain incompletely verified across tuning and held-out runs. Registry input and output price ratios are 8.82 and 25 respectively; actual paid price ratios are unverified.

## Recovery limitations

Alternative providers passed independent smoke tests but
have zero registry prices. The required price ratio is
not established. No official rerun was performed with
these providers. Recovery code is isolated at commit 9c8d5b7.

## Rubric review limitations
The final official results are collected; the earlier pending-verification note is superseded. No successful held-out call sequence exists for Best. Cache TTL=0 does not reproduce observed provider cache warmth. The fresh-session command and compaction hook have not been validated end-to-end. A definitive causal Brier score is unavailable. The new audit computes from preserved traces, not provider invoices. A clean-machine installation remains unverified. Recovery model pricing does not demonstrate the required 3× ratio. No official rerun or implementation modification was made during this documentation review.

The previous extension typecheck limitation has been
addressed using pinned Pi 1.8.0 declarations and TypeScript
import configuration. Live runtime validation remains limited.
Dependency installation reported two low-severity vulnerabilities;
no forced dependency upgrades were applied.
