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
