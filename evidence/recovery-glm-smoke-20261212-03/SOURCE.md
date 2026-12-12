# Recovery GLM smoke `smoke-20261212-03`

Supplementary recovery-pool smoke on the repository smoke task, using the GLM economy model that was later replaced. It is not an official result.

- **Code:** `provenance.json` records `git_head` 198d3ee, but the recovery changes were not yet committed. Its 23 hashed source files are identical to those files at commit `972da4f`. Files outside the hash list are not covered, and the run is not claimed to correspond to any commit beyond those hashes.
- **A** (pinned `openrouter/nvidia/nemotron-3-ultra-550b-a55b:free`):
  - reward 1 in 40.33 s (Harbor job start to finish);
  - 6 successful calls and 5 tool outcomes;
  - receipt reported cost $0, with OpenRouter-reported usage cost.
- **B** (pinned `nvidia/z-ai/glm-5.3-flash`):
  - reward 0 after `AgentTimeoutError` (“Agent execution timed out after 300.0 seconds”);
  - 3 provider requests: one successful call with 3 tool outcomes, one failure “Connection error.: other side closed (UND_ERR_SOCKET)”, and a third request with no recorded response before the timeout;
  - no final receipt.
- **Best:** not run.

## Files

- `provenance.json`, `*/job-result.json` (Harbor job `result.json`), `*/reward.txt` and `*/router-trace.jsonl` are byte-identical copies of the local run artifacts.
- `B/provider-error.jsonl` contains the error message extracted from the Pi session log. A recorded no provider error, so it has no error file.
- `B/exception-final-line.txt` is the last line of Harbor’s `exception.txt`. The traceback above it was omitted because it contains local file-system paths.
- Pi session logs, trajectories and Harbor job logs were not copied.
