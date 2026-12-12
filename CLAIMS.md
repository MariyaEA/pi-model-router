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

## Evidence index for rubric review
- Core tests: `evidence/preflight/unit-tests.txt`, `tests/unit/`; configured typecheck does not cover all extension behavior.
- Switch feasibility: `evidence/harbor-smoke/successful-switch.jsonl` calls 4–6 and `evidence/harbor-smoke/reward.txt`; pre-freeze only. Numerical comparison in DESIGN.md.
- Synthetic cache economics: `src/economics/estimator.ts` (`estimateSwitch`), `tests/unit/economics.test.ts` and `tests/unit/coordinator.test.ts`; not measured production savings.
- Official outcomes: `runs/{A,B,Best}/<task>/verifier/reward.txt` and raw `traces/`; recompute with `scripts/audit-results.py`. No quality or cost-per-pass improvement established.
- Recovery: `evidence/recovery-smoke/` and RECOVERY.md; independent smoke only, not held-out evidence.

The extension and integration tests now pass TypeScript
validation against the pinned Pi 1.8.0 declarations.
All 60 tests pass. No evaluated router source was changed.
