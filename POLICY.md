# Routing policy

| Rule | Enforcement |
|---|---|
| P01 | Allowlisted models only; unknown recommendations fall back to frontier; unknown active models abort. |
| P02 | Observed payments/auth paths require frontier; protected tool operations are guarded. |
| P03 | Downgrade requires at least three successful steps and no active failures. |
| P04 | Reject invalid or exhausted session cost and block calls projected to exceed USD 2. |
| Economics | Optional switches require positive estimated savings; mandatory escalation takes precedence subject to budget. |

Rules engine: two consecutive tool or test failures trigger escalation; three successful steps can propose economy. Adaptive engine: weighted risk uses tool failures ×2 and test failures ×3; risk ≥4 proposes frontier. Both remain subordinate to policy.

Latency target: 15 seconds; not a verified hard enforcement mechanism. Provider pacing is local to the session and does not guarantee quota compliance. Protected-path detection is heuristic. The `/route off` command disables automatic routing, not the protected-tool guard, and does not restore the original model automatically.
