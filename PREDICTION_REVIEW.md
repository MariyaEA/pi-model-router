# Original prediction adjudication

[PREDICTIONS.md](PREDICTIONS.md) defines the mechanisms, probabilities and original tuning-and-held-out window. The [adjudication records](prediction-adjudication.json) retain them with exposure, evidence and uncertainty for each event.

## What counts as an outcome

[PREDICTIONS.md](PREDICTIONS.md) is unchanged since the interim, and it fixes the rule. It predicts the probability that *my own plugin* causes each failure "during this week's tuning and held-out runs". It defines "causes it" as "a FAILURES.md entry with the same mechanism, seen in my traces". The final rubric scores "PREDICTIONS.md against FAILURES.md" and asks "which predicted failures happened, and why the others did not". Two readings are reported:

| Reading | Rule | P1 | P2 | P3 | Brier |
|---|---|---:|---:|---:|---|
| **Operational definition (primary)** | 1 if a trace-supported FAILURES.md entry has the same mechanism, otherwise 0 | 0 | 0 | 1 (F02) | **0.1104667** full set, 3/3 resolved |
| Evidence coverage (alternative) | 0 only if the evidence rules the mechanism out across the window | unresolved | unresolved | 1 | 0.2025 resolved subset (1/3); full set undefined, bounds 0.1104667–0.4904667 |

**What 0 means.** Under the operational reading, 0 means no matching event was documented in the preserved traces. It is not proof the mechanism never happened:

- P1's floor was never exercised. No trace touched `payments/` or `auth/`.
- P2 could not be checked against complete raw provider payloads.

**P3 sensitivity.** If P3 required a stale per-model tariff or a switch on the affected call, it would also be 0 under the operational reading. The full-set Brier would then be **0.1438**: (0.08² + 0.35² + 0.55²) / 3.

## The evaluation window

The window is "this week's tuning and held-out runs". The recovery smokes and the recovery diagnostic ran on 2026-12-12, inside this week, and the diagnostic used the held-out IDs. An earlier version of this review said they were "after the window". **That was wrong and is withdrawn.** They were examined instead:

- **P1:** 14 preserved recovery and supplementary router traces contain 0 protected-path observations and 0 P02 decisions.
- **P2:** OpenRouter recorded 837,344 cache-read tokens over 57 successful calls. NVIDIA recorded 0 cache reads over 9 successful calls. Its raw usage was not preserved, so that zero can't be classified either way, and no failure entry records it.
- **P3:** every recovery price and forecast was $0, so no forecast drift could occur.

None of them adds a matching FAILURES.md entry or changes a label.

## Revision history

1. **First review:** P1=0, P2=0, P3=0, full-set Brier **0.1438**.
2. **Second review:** P1 and P2 unresolved and P3=1, giving a resolved-subset Brier of 0.2025. This separated "not confirmed" from "verified absent", and isolated the $0.00008192 cache term behind P3.
3. **This review:** reports both readings and makes the committed operational definition primary. It also withdraws the post-window statement.

The original wording, probabilities and definition are unchanged; the SHA-256 is checked by the scoring script.

## Evidence per prediction

**P1.** The independent reviewer scanned 92 preserved trace files and found zero protected-path exposure, including no `payments` or `auth` paths and no P02 hits. The scan found no floor violation and no chance to observe one. That is 0 under the operational reading and unresolved under the evidence-coverage reading. Completeness of the historical tuning corpus remains unverified.

**P2.** The frozen traces record **167,554** normalized Gemini cache-read tokens in A and **3,328** normalized Groq cache-read tokens in B. B’s Groq pyinfra call records **827 uncached input tokens** and **1,024 cache-read tokens**. Its uncached input cost is exactly **$0.00014059**, or **827 × $0.17 per million**. The successful tuning switch sequence also records **1,024** cache-read tokens on call 5. These observations weigh against systematic zeroing of cached tokens and show that pyinfra’s cached tokens were excluded from its uncached input charge. They do not rule out a wrong-field decode on another provider, response shape, or call in the original window. Without complete raw-to-normalized comparisons, the evidence-coverage reading leaves P2 unresolved. The operational reading records 0 because no failure entry has this mechanism. [Frozen aggregates](RESULTS.md) · [Groq pyinfra trace](traces/B/pyinfra-dev__pyinfra-1679_interface.jsonl) · [Tuning trace](evidence/harbor-smoke/successful-switch.jsonl)

**P3.** Historical call 5 stayed on Groq after the earlier switch. Zero TTL was a deliberate global default. It treated the observed cache hits as cold on this call, making the forecast conservative. The observed monetary tariffs reconcile to Pi usage cost at the recorded quantities.

| Call 5 reconciliation | USD |
|---|---:|
| Forecast | 0.00057097 |
| Pi-reported usage cost | 0.00014015 |
| Signed error, reported minus forecast | −0.00043082 |
| Token-volume contribution | −0.00034890 |
| Cache-assumption contribution | −0.00008192 |
| Pricing residual, at displayed precision | 0 |

Approximately **81%** of the absolute error came from the volume assumption. The cache term still directly supports the predicted wrong cache-lifetime mechanism if it covers a wrong effective reuse assumption in the switch-cost estimator, including a stay decision. Under a narrower interpretation requiring a verified stale per-model tariff or a switch on the affected call, P3 remains unresolved. No provider invoice discrepancy or realized routing savings was established. [Historical reconciliation](scripts/switch-evidence.py)

## Brier calculation and sensitivity

Run `python3 -B scripts/score-predictions.py`. It checks the PREDICTIONS.md hash and scores every reading in [prediction-adjudication.json](prediction-adjudication.json).

| Reading | Resolved | Resolved-subset Brier | Full-set Brier | Full-set bounds |
|---|---:|---:|---:|---:|
| Operational definition (primary) | 3/3 | 0.1104667 | **0.1104667** | n/a |
| Operational, P3=0 (narrow P3) | 3/3 | 0.1438 | 0.1438 | n/a |
| Evidence coverage | 1/3 | 0.2025 | undefined | 0.1104667–0.4904667 |
| Evidence coverage, P3 unresolved | 0/3 | undefined | undefined | 0.1104667–0.5238 |

**Arithmetic.**

- Primary reading: (0.08−0)² + (0.35−0)² + (0.55−1)² = 0.0064 + 0.1225 + 0.2025 = 0.3314, and 0.3314 / 3 = **0.1104667**.
- Narrow P3: 0.0064 + 0.1225 + 0.3025 = 0.4314, and 0.4314 / 3 = **0.1438**.
- For the narrow-P3 row, `--p3-unresolved` prints the operational bounds 0.1104667–0.1438.

**Why P1 and P2 did not happen.**

- P1's floor was never reached: no held-out, tuning or recovery task touched a protected path. The design applies the floor after the engine, and that was tested (`pi-runtime.test.ts` "enforces the same protected floor with the %s engine") but never exercised live.
- P2: each adapter reported positive cache reads, and the pyinfra input charge excludes them.

**Why P3 happened.** The global zero-TTL assumption is a cache-lifetime table entry that was wrong for Groq call 5.
