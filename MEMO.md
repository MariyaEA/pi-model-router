# Decision memo

Recommendation: retain the router as an experimental prototype; do not adopt it as a proven cost-saving system yet.

The frozen evaluation completed five identical tasks per configuration. A, B and Best each passed zero tasks. Harness-reported costs were $0.186185, $0.00866458 and $0 respectively. Cost per pass is undefined. Best was not worse than A by reward on any task, but equal failure is not evidence of preserved quality. Best made five stay decisions and no switches because each first provider request failed. B had one agent timeout. A pre-freeze smoke switch and 55 passing core tests support feasibility, not held-out effectiveness.

Next: validate provider access and quota capacity on independent smoke tasks, calibrate cache lifetime and pricing against successful calls, verify fresh-session and protected-path behavior, and repeat evaluation only under a disclosed permitted protocol. Preserve the original results. Do not claim savings from failed requests.

## Engineer experience

The /route command exposes routing receipts and model usage.
The /route off command disables automatic routing without
automatically restoring the starting model. Protected-tool
enforcement remains active.

Independent provider recovery passed three smoke trials.
The economics guard correctly rejected zero-saving switches.
Retain this as supplementary evidence, not a replacement
for the official benchmark.
