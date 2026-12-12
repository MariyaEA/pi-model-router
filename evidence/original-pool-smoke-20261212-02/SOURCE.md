# Original-pool live smoke `smoke-20261212-02`

Supplementary smoke on the repository smoke task. It is not an official held-out result.

- **Run:** arm A only, pinned `google/gemini-3.5-flash` at `medium`. Harbor 0.28.0, Pi 1.8.0. Started 2026-12-12 16:20:25 local time (13:20 UTC) and finished 17.47 s later.
- **Code:** `provenance.json` records `git_head` 198d3ee. Its 21 hashed source files are identical to those files at commit `198d3ee`. Files outside that list are not covered.
- **Outcome:**
  - reward 0 and zero Harbor exceptions;
  - one `provider_request` and one `provider_failure`, then a receipt with reported cost 0;
  - the single Gemini call returned HTTP 429 `RESOURCE_EXHAUSTED`, “Generate content requests per day limit exceeded on Free Tier”, `quotaValue` 20. The quota dimension names model `gemini-3.6-flash` although the request named `gemini-3.5-flash`.
- **Not run:** B and Best. The arm checker stops on `provider_failure`.

## Files

- `provenance.json`, `A/job-result.json` (Harbor job `result.json`), `A/reward.txt` and `A/router-trace.jsonl` are byte-identical copies of the local run artifacts.
- `A/provider-error.jsonl` contains the error message extracted from the Pi session log. It includes timestamp, provider, model and stop reason, and is otherwise unchanged. It contains no project or account identifier.
- `A/harbor-network-policy-warning.txt` is the de-duplicated line from Harbor's `job.log` reporting that the run-specific host allowlist was ignored because the effective network policy was public.
- The Pi session log, trajectory and the rest of the Harbor job logs were not copied. They contain the task prompt, model output and local paths.
