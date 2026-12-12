# Memo: model routing for Pi

**To:** VP of Engineering, Copperline
**Re:** whether to adopt the Pi routing plugin

**Recommendation: keep the router as an experimental harness. Do not adopt it as a cost-saving system yet.** The held-out results show neither savings nor preserved quality.

**What the held-out runs showed** (5 tasks per arm, frozen build `000e4fe`, [RESULTS.md](RESULTS.md)):

| | Always Gemini (A) | Always Groq (B) | Routed (Best) |
|---|---:|---:|---:|
| Tasks passed | 0/5 | 0/5 | 0/5 |
| Reported cost | $0.1861851 | ≥$0.00866458 (one receipt missing) | $0 |
| Model switches | 0 | not known for one task | 0 |

- **Savings:** routing saved nothing measurable. Best's $0 means its first calls failed at the provider before any usage was recorded. It is not a saving.
- **Cost:** the time spent building and running the router. Best was never worse than A on any task, because all five pairs tied at zero, so the runs give no evidence either way on quality.
- **Spend per solved task:** cost per pass is undefined because nothing passed.

**What an engineer sees:**

- `/route` explains the latest five decisions in plain words: which model, why, which policy rule applied, the estimated cost of staying and of the alternative, and the reported cost of the call.
- At the end of an interactive run, Pi displays reported session usage cost separately from the pinned-to-A figure, which is labelled "ESTIMATE — counterfactual, not measured spend or verified savings".
- Every decision is written to a JSONL trace.
- Routed and manual modes require the frontier model for recognized payments/auth paths. Indirect paths may escape classification. Pinned benchmarks do not apply this intervention.

**How to turn it off:**

- `/route off` restores the engineer's own model and effort, and stops routing.
- The allowed-model list and the payments/auth protection still apply after that.
- `/route on` resumes routing.

**Since the evaluation:**

- The router gained deadlines, cache-aware cost estimates and session accounting. These are tested, but not on held-out tasks.
- A zero-cost replacement model pool completed one smoke task in all three modes.
- Its held-out diagnostic stopped at 0/5 after a provider quota limit.
- These are diagnostics, not results ([RECOVERY.md](RECOVERY.md)).

**Before reconsidering:** run an authorized held-out evaluation on a funded model pool with at least a 3× price spread, and compare cost per solved task against the always-Gemini arm.
