# Independent provider recovery experiment

Original evaluated implementation: 000e4fe
Original evidence checkpoint: e696aee

## Results

| Configuration | Reward | Calls | Switches | Reported cost | Runtime |
|---|---:|---:|---:|---:|---:|
| A | 1 | 6 | 0 | $0 | 31s |
| B | 1 | 4 | 0 | $0 | 203s |
| Best | 1 | 6 | 0 | $0 | 30s |

All three smoke trials passed without exceptions.
All 55 unit tests and the TypeScript check passed.

## Routing behavior

Best recommended the economy model on calls 4, 5 and 6.
The economics guard retained the current model because
both providers had zero registry prices.

This demonstrates rejection of economically unjustified
switching, not successful cross-provider switching.

## Limitations

- These are independent smoke tests, not held-out results.
- Both registry prices are zero.
- The required 3x price difference is not established.
- Relative model capability has not been established.
- Official rerun eligibility remains unverified.
- Harbor reported that the network policy was public.
- The original official evaluation remains unchanged.

Evidence: evidence/recovery-smoke/

## Recovery v2 configuration

The results above remain the historical recovery smoke from commit `9c8d5b7`. Recovery v2 uses the current router and does not reuse those results as new evidence.

| Pool | Frontier | Economy |
|---|---|---|
| `original` (default) | `google/gemini-3.5-flash` | `groq/openai/gpt-oss-20b` |
| `recovery` | `openrouter/nvidia/nemotron-3-ultra-550b-a55b:free` | `nvidia/nvidia/nemotron-3.5-lightning-30b-a3b` |

Set `ROUTER_MODEL_POOL=recovery` for a recovery run. The original A/B/Best commands require the original pool. In recovery, A pins OpenRouter and B pins NVIDIA at medium effort. Best starts on the recovery frontier at medium with the rules engine. The router validates both recovery catalog entries against their configured endpoint and explicit zero input, output, cache-read and cache-write tariffs. It rejects alternate model lists and requires the exact recovery model in the outbound primary payload. OpenRouter primary requests disable fallback and carry zero maximum-price constraints. Recovery cache warming is vetoed. After any recovery response reports a nonzero cost, the router marks usage invalid and blocks every later recovery turn in routed, pinned and manual modes.

B’s `medium` thinking effort is enforced in Pi state and checked by the pin guard, but it is not transmitted to NVIDIA. The Pi 1.8.0 catalog entry for `nvidia/nvidia/nemotron-3.5-lightning-30b-a3b` sets `supportsReasoningEffort: false`, so its adapter sends no reasoning-effort parameter. The provider applies its own default. OpenRouter receives `medium` through its thinking-level map.

Recovery uses **5,000 ms per provider** as a local pacing assumption for routed calls. It is not a measured or published provider quota. The existing deadline and response headroom still apply. Set `ROUTER_OPENROUTER_CACHE_TTL_MS` or `ROUTER_NVIDIA_CACHE_TTL_MS` only to supply an explicit operator assumption. Unknown TTL stays cold. Original TTL variables `ROUTER_GEMINI_CACHE_TTL_MS` and `ROUTER_GROQ_CACHE_TTL_MS` are forwarded for the original pool.

**Summaries are vetoed in recovery.** Pi 1.8.0 sends compaction and tree-summary requests outside `before_provider_request`, so the router cannot add the OpenRouter fallback and maximum-price restrictions to them. To keep the zero-budget constraint, recovery cancels every compaction and every summarized tree navigation before the summary request is sent, and records `recovery_summary_vetoed`. Tree navigation without a summary still works. As a result, a recovery session cannot shrink its context. A task that reaches the model’s context limit fails instead of compacting. Any trial with a veto stops the arm check because the veto is recorded as a policy block. The original pool keeps Pi’s compaction and tree summaries unchanged.

**Equal zero tariffs remove cost-driven downgrades.** Both recovery models have identical zero registry tariffs, so every stay and switch estimate is $0. An optional downgrade needs positive estimated savings, so Best never downgrades to the economy model on cost, even when the engine proposes it. Mandatory switches still occur. The protected-path floor (P02) and any escalation from economy to frontier, such as repeated-failure escalation, switch regardless of cost. The latency fallback can move to the other model when the current provider lacks response headroom. Recovery routing therefore does not exercise the router’s switch economics.

Both recovery catalog prices are **zero**. The required 3× pricing ratio is unestablished, relative model capability and live quota are unverified, and a zero registry price does not establish invoice cost or account eligibility. Only the configured recovery endpoints are intended. Verify that the account can use them without charges before granting live authorization.

### Offline preflight and future authorized commands

```bash
ROUTER_MODEL_POOL=recovery python3 -B scripts/provider-preflight.py
```

Add `--require-credentials` to require `OPENROUTER_API_KEY` and `NVIDIA_API_KEY` by presence only. The preflight does not call a provider. The following live commands require separate authorization and were not executed during this implementation.

```bash
ROUTER_MODEL_POOL=recovery ROUTER_ALLOW_LIVE_SMOKE=1 ROUTER_RUN_ID=smoke-new \
  bash scripts/run-benchmarks.sh smoke

ROUTER_MODEL_POOL=recovery ROUTER_ALLOW_OFFICIAL=1 ROUTER_ALLOW_RECOVERY_DIAGNOSTIC=1 \
  ROUTER_RUN_ID=diagnostic-new bash scripts/run-benchmarks.sh diagnostic

python3 -B scripts/audit-results.py \
  --jobs artifacts/recovery-v2/recovery_diagnostic/diagnostic-new --verify --summary
```

The legacy held-out authorization flag protects access to the fixed tasks in the diagnostic command. It does not classify the run as official. Smoke results live under `artifacts/recovery-v2/smoke/`. Held-out diagnostic results live under `artifacts/recovery-v2/recovery_diagnostic/` and are labeled as recovery diagnostics in the report. Neither location replaces the original frozen evidence. Arm checks retain the existing failure stops and require a recovery receipt with zero reported cost.

### Recovery economy model revision

On 2026-12-12, GLM-5.3-Flash was replaced experimentally
with Nemotron 3.5 Lightning following a failed recovery
smoke (smoke-20261212-03).

OpenRouter passed with reward 1 in 40 seconds.
GLM received reward 0 after an AgentTimeoutError.
Best was not executed.

Lightning subsequently passed two standalone API probes:
- Basic response: HTTP 200, 1.7553 seconds.
- Structured bash tool call: HTTP 200, 1.083395 seconds.

These probes do not establish multi-turn coding reliability,
streaming compatibility, or held-out performance.
Historical GLM evidence remains unchanged.
Both recovery models retain zero registry tariffs;
the required 3x pricing difference remains unestablished.
