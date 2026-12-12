# Evidence-calibrated claims

**Confidence scale:**

- **High:** recomputed directly from committed raw evidence.
- **Medium:** supported by committed evidence, but by one observation or by a reading that a reasonable reviewer could dispute.
- **Low:** plausible from the evidence but not established.

These claims cover the frozen held-out evaluation. See [SUPPLEMENTARY_EVIDENCE.md](SUPPLEMENTARY_EVIDENCE.md) for controlled tests, tuning and later provider diagnostics.

## Frozen held-out evaluation (`000e4fe`, policy 1.0.0)

| # | Claim | Confidence | Evidence | Limit |
|---|---|---|---|---|
| C1 | A, B and Best each scored 0/5 on the five held-out tasks. All five Best/A pairs tie at 0. | High | [runs/](runs/) `*/verifier/reward.txt`; `python3 -B scripts/audit-results.py --verify --summary`; [RESULTS.md](RESULTS.md) | No arm passed, so cost per pass is undefined. No claim about quality preservation is possible. |
| C2 | Reported Pi usage cost was A $0.1861851, B $0.00866458 (partial) and Best $0. | High | [RESULTS.md](RESULTS.md) primary table, recomputed from [traces/](traces/) | Registry-priced, not invoiced. B is missing its pyinfra receipt. Best's $0 means no usage was recorded (its first calls failed), not savings. |
| C3 | Best made five stay decisions and no switches. Each first call failed at the provider. | High | [traces/decisions/](traces/decisions/), [traces/Best/](traces/Best/) | No held-out switch exists, so held-out switch economics can't be checked against reported usage. |
| C4 | The frozen plugin did not rewrite the request: all 102 context records in A, B and Best show `mutation: "none"`. | High | [traces/](traces/) `context` records | This covers what the router logged, not what the provider received. |
