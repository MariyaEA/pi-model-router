# Evidence-calibrated claims

| Claim | Confidence | Evidence / qualification |
|---|---|---|
| Core policy, economics, engines and state logic have automated tests | High for tested cases | `evidence/preflight/unit-tests.txt`: previously reported 55 passing tests; inspect log. |
| A cross-provider switch can succeed | Moderate | `evidence/harbor-smoke/successful-switch.jsonl` and associated reward; pre-freeze smoke only. |
| Cache-aware switching can reject an uneconomic downgrade | High for tested synthetic cases | Economics and coordinator unit tests; not a measured production saving. |
| Routing reduces real benchmark cost without reducing success | Not established | Requires complete official comparison. |
| All context and policy guarantees hold in real tasks | Not established | Integration coverage and known gaps limit this claim. |

Reported model costs are registry-derived estimates, not invoices. Smoke results must not be substituted for held-out results. Do not infer missing usage as zero or a missing prediction outcome as false.

## Final evaluation claims

- High confidence: 55 core unit tests passed and the configured TypeScript check succeeded. This does not establish extension-wide type safety.
- Moderate confidence: a pre-freeze smoke run demonstrated a cross-provider switch; the frozen held-out evaluation did not reproduce it.
- High confidence in recorded outcomes: A, B and Best each returned five zero rewards. Best made five stay decisions and no switches. See RESULTS.md and traces/.
- Not established: savings per successful task, production reliability, or quality-preserving routing. All cost-per-pass denominators are zero.

## Supplementary recovery evidence

High confidence for the observed smoke trials: all three
alternative-provider configurations passed with zero exceptions.
Best rejected three downgrade recommendations because both
registry prices were zero. See evidence/recovery-smoke/ and
RECOVERY.md. This does not establish held-out effectiveness.
