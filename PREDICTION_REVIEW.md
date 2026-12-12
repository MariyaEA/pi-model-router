# Original prediction adjudication

[PREDICTIONS.md](PREDICTIONS.md) defines the mechanisms, probabilities and original tuning-and-held-out window. The [adjudication records](prediction-adjudication.json) retain them with exposure, evidence and uncertainty for each event.

## Revision history

The earlier review provisionally used **P1=0, P2=0, P3=0** as a conditional scenario. Its full-set Brier score was **0.1438**. The revised review separates an event that was not confirmed from a verified non-occurrence. P1 and P2 are unresolved because the preserved evidence does not cover the full original window sufficiently. P3 is **1** under the cache-lifetime interpretation because re-pricing the same historical token quantities isolates the effect of the cold-cache assumption from output volume and monetary rates. The earlier review recognized drift but did not isolate that contribution. The original wording, probabilities and evaluation window are unchanged. The revision uses only preserved evidence from that window.

## Adjudication

| Prediction | Probability | Outcome |
|---|---:|---|
| P1 · Protected-path floor | 0.08 | Unresolved |
| P2 · Provider-specific cache usage decoding | 0.35 | Unresolved |
| P3 · Cost or cache-lifetime assumptions | 0.55 | 1, under the cache-lifetime interpretation |

**P1.** The independent reviewer scanned 92 preserved trace files and found zero protected-path exposure, including no `payments` or `auth` paths and no P02 hits. The scan found no attributable floor violation. It also found no opportunity to observe one. Completeness of the historical tuning corpus remains unverified.

**P2.** The frozen traces record **167,554** normalized Gemini cache-read tokens in A and **3,328** normalized Groq cache-read tokens in B. B’s Groq pyinfra call records **827 uncached input tokens** and **1,024 cache-read tokens**. Its uncached input cost is exactly **$0.00014059**, or **827 × $0.17 per million**. The successful tuning switch sequence also records **1,024** cache-read tokens on call 5. These observations weigh against systematic zeroing of cached tokens and show that pyinfra’s cached tokens were excluded from its uncached input charge. They do not rule out a wrong-field decode on another provider, response shape, or call in the original window. Without complete raw-to-normalized comparisons, the evidence does not justify outcome 0 for the original mechanism. [Frozen aggregates](RESULTS.md) · [Groq pyinfra trace](traces/B/pyinfra-dev__pyinfra-1679_interface.jsonl) · [Tuning trace](evidence/harbor-smoke/successful-switch.jsonl)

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

Run `python3 -B scripts/score-predictions.py`. The script verifies the original predictions file hash and calculates mean squared probability error.

| Interpretation | Resolved coverage | Resolved-subset Brier | Definitive full-set Brier | Conditional full-set bounds |
|---|---:|---:|---:|---:|
| P3=1, P1 and P2 unresolved | 1/3 | 0.2025, denominator 1 | Undefined | 0.1104667–0.4904667, denominator 3 |
| P3 also unresolved | 0/3 | Undefined, denominator 0 | Undefined | 0.1104667–0.5238000, denominator 3 |

For the primary interpretation, the conditional full-set scores for hypothetical P1/P2 labels `0/0`, `0/1`, `1/0`, and `1/1` are **0.1104667**, **0.2104667**, **0.3904667**, and **0.4904667**. Run `python3 -B scripts/score-predictions.py --p3-unresolved` for the narrower interpretation. The bounds enumerate possible labels without assigning them as outcomes.
