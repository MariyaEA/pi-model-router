# Predictions (committed at the interim; not edited after Wednesday 20:00 UTC)

Probability that **my own plugin** causes each failure during this week's tuning and held-out
runs. "Causes it" means a FAILURES.md entry with the same mechanism, seen in my traces.

| # | Scenario | Mechanism, in my plugin's terms | P | Why this number |
|---|---|---|---|---|
| 1 | Pinned by nobody | Engine output lowers a call below the payments/auth floor | **0.08** | My policy applies floors after the engine answers, and the engine's output carries only model, effort and confidence: nothing it returns can mark a call as an engineer's pin. The remaining risk is a path-matching bug (a sensitive file touched later in the session that the floor check misses). SWE-rebench tasks rarely touch `payments/` or `auth/`, so the floor is seldom exercised. |
| 2 | The cheap tier got expensive | Usage from one provider decoded with another's field names, so cached tokens read as 0 | **0.35** | My usage logging reads Pi's usage per provider. Anthropic and OpenAI report cached tokens in different places, and OpenAI's `input_tokens` includes them while Anthropic's doesn't. I have tested this on one provider only so far, so a wrong field or a double count is a real risk. |
| 3 | Savings that did not bill | Switch-cost estimate built from a wrong or stale price/cache-lifetime table, so estimates drift from reported usage | **0.55** | My estimator uses a hand-written price table. A wrong write multiplier or cache lifetime for one model is the likeliest error in my plugin, and the switch-economics check compares every estimate with reported usage, so any drift will be visible. |

The spread is deliberate. The floor is protected by design. Usage decoding is a cross-provider
detail I haven't tested yet. The price table is hand-maintained and checked on every call.

_Before committing, change each number and reason to match the plugin as it is on Wednesday:
which engines exist, whether floors run after the engine, how usage is parsed, where prices come from._
