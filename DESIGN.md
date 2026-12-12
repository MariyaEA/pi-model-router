# Routed Pi harness — design

## Architecture
Pi 1.8.0 runs the agent. The extension observes runtime signals, invokes a decision engine, applies independent policy, estimates switching economics, and requests a model change through Pi. Harbor 0.28.0 supplies benchmark environments and verification. The router is separate from the agent and verifier.

`RuntimeState → DecisionEngine → Policy → Cost estimator/coordinator → Pi model selection → Usage and trace`

Rules and adaptive engines are deterministic, non-LLM alternatives. Rules is the selected Best engine. Both use successful steps and tool/test failures; adaptive combines failure signals into a weighted risk score. Neither engine may override policy.

## Switching economics
For each candidate call, estimated cost is the sum of uncached input, cache reads, cache writes and output tokens multiplied by their respective per-million-token prices. A warm prefix can make staying cheaper than switching. Compaction, a fresh subtask or expiry invalidates assumed warmth. Mandatory escalation overrides a cheaper estimate, subject to the budget guard. Registry pricing and conservative TTL assumptions are estimates, not invoices. The expected output assumption is 1,000 tokens.

## Context integrity
Normal routing retains the Pi session. Fingerprints record observed context and provider payloads; they do not establish semantic equivalence across providers. Compaction resets prefix assumptions. The written-subtask command constructs a new prompt from an objective, constraints, relevant files and acceptance criteria. End-to-end fresh-session behavior remains unverified.

## Evaluation
A pins Gemini 3.5 Flash; B pins Groq GPT-OSS 20B; Best starts on Gemini with rules routing enabled. All use the same five official tasks. Baseline B retains the protected-tool guard, a comparison limitation. Official results must be reported separately from smoke tests. The implementation is frozen before official evaluation; documentation does not alter runtime behavior.

## Observed switch and context boundary
In `evidence/harbor-smoke/successful-switch.jsonl`, call 4 (pre-freeze), the 1,737-token prefix, 31 new tokens and assumed 1,000 output tokens yielded stay $0.011652 and switch $0.00066056. The switch was selected before `pi.setModel`; the next usage event names Groq and records 1,204 input and 29 output tokens, $0.00021512. The $0.00044544 difference reflects different actual token quantities, not verified billing savings. Call 5 estimated $0.00057097 but recorded $0.00014015, including 1,024 cache-read tokens despite TTL=0. The conservative TTL and fixed output assumption limit calibration. No successful held-out switch was available. `estimateSwitch` models loss of reusable provider prefix cache, not loss of conversation messages; cold cache removes the warm-stay advantage but does not guarantee switching is cheaper. Normal context and before-provider-request hooks observe fingerprints; pacing delays requests, not their messages, system prompt or tool list. The subtask command intentionally starts a new session with the written specification; integration behavior is unverified.
