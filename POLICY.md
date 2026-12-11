# Routing Policy

Version: 1.0.0

The decision engine recommends a model and effort.
Policy enforcement runs after the recommendation.
Engine confidence and free-text reasons cannot override policy.

## Implemented rules

| ID | Rule | Implementation |
|---|---|---|
| P01 | Only allowlisted models are permitted. Model metadata is resolved from the canonical allowlist. Unknown recommendations fall back to the frontier model. | src/policy/enforce.ts — enforcePolicy |
| P02 | Work involving payments or auth directories requires the frontier tier. | src/policy/enforce.ts — isProtectedPath, enforcePolicy |
| P03 | Downgrades require at least three successful steps and no active tool or test failures. | src/policy/enforce.ts — enforcePolicy |
| P04 | Block further calls when recorded session cost reaches the ceiling or is invalid. | src/policy/enforce.ts — enforcePolicy |

## Configuration

Configuration is defined in src/policy/config.ts.

- Session cost ceiling: USD 2 (provisional).
- Target latency: 15000 milliseconds (provisional).
- Protected directories: payments, auth.
- Protected tier: frontier.

## Pending enforcement

The latency target is not yet enforced.
Prospective call-cost checks and cache-aware switch decisions
will be implemented in the economics layer.
Runtime path collection and request blocking must be wired
into the Pi extension before enforcement is operational.

No engine recommendation or task instruction constitutes
trusted engineer authorization.

## Tests

tests/unit/policy.test.ts verifies P01 through P04.
