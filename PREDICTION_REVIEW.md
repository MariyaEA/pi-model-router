# Prediction outcome review

Original probabilities are preserved in PREDICTIONS.md.

## P1: Pinned by nobody (0.08)

Status: Not observed; insufficient protected-path exposure.

Evidence:
evidence/harbor-smoke/successful-switch.jsonl, call 4.

The downgrade followed three successful steps with no
protected paths recorded. No protected-floor violation
was established. This does not prove universal safety.

## P2: The cheap tier got expensive (0.35)

Status: Not confirmed.

Evidence:
evidence/harbor-smoke/successful-switch.jsonl, call 5.
evidence/smoke/cross-provider-failure.jsonl, calls 4-5.

The successful trace recorded 1024 cached tokens.
The failed requests recorded zero usage. No evidence
established incorrect provider-specific field decoding.

## P3: Savings that did not bill (0.55)

Status: Partial supporting evidence; cause unconfirmed.

Evidence:
evidence/harbor-smoke/successful-switch.jsonl, call 5.
evidence/smoke/initial-provider.jsonl, call 1.

The estimator assumed a cold cache because TTL was zero,
but subsequent usage reported 1024 cached tokens.

The initial-provider estimate was $0.009 compared with
a reported registry-derived cost of $0.003708.

The fixed output-token assumption and conservative cache
assumptions explain potential estimation drift. Incorrect
provider billing or stale monetary prices were not proven.

## Conditional Brier score

Using observed-event labels of 0, 0, 0:

Brier = (0.08^2 + 0.35^2 + 0.55^2) / 3
      = 0.1438

If P3 is classified as occurring:

Brier = (0.08^2 + 0.35^2 + (0.55-1)^2) / 3
      = 0.1104667

The first score is conditional, not definitive.
Unknown causal outcomes are not proven negatives.

## Evaluation limitations

The official benchmark produced zero successful tasks.
Provider failures and a timeout limited exposure to
the predicted mechanisms.

The successful switching trace is supplementary tuning
evidence, not evidence of held-out cost savings.

Reported costs are registry-derived estimates, not
verified provider invoices.
