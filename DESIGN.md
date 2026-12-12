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
