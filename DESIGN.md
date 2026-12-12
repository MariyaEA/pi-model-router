# Routed Pi harness

## Architecture and policy

Pi 1.8.0 runs the agent. Harbor 0.28.0 supplies evaluation environments and verification. The extension observes runtime signals, asks one of two deterministic engines for a recommendation, applies independent policy and switching economics, then requests model and effort changes through Pi. See POLICY.md for the routed, manual, and pinned modes and their enforcement boundaries.

The cost projection prices uncached input, cache reads, cache writes, and output separately. It uses registry rates and the recent successful per-model output p75, with a 1,000-token cold-start assumption. Staying may benefit from a reusable prefix. Switching invalidates that local assumption. Provider TTL is unknown by default. A versioned operator assumption enables reuse modeling after a matching logical prefix and successful cache-read observation. An estimate and Pi-reported usage serve different purposes. Neither establishes billed spend.

## Same-session switches

The router compares logical snapshots immediately before and after Pi changes the selected model and effort. Each snapshot records the session ID and fingerprints of the system prompt, the projected transcript, and active tool declarations with schemas. The projected transcript contains ordered messages and tool call/result relationships. A mismatch blocks the turn. The router traces the requested and effective model and effort, the logical context at Pi’s final context hook, and a separate fingerprint of the provider payload.

The logical snapshot supports comparison at the same lifecycle boundary. Wire payloads can differ in tool argument encoding, call IDs, and provider-specific reasoning data. Controlled Pi integration tests verify both switch directions with existing tool history and a successful tool after each switch. They do not establish universal compatibility across providers or actual remote cache reuse.

## Compaction and subtasks

On successful Pi compaction, the extension clears reusable-prefix size and age while retaining protected-path history and task spend. Pi’s default summarizer bypasses the router’s provider request hook and its request pacing and deadline enforcement. The extension accounts for reported summary usage and links the compaction entry ID to later context, decisions, and request traces. After compaction, when Pi’s context count is unavailable, the estimator uses Pi’s message-token heuristic for the projected transcript. A failed response cannot repopulate the reusable prefix. Local invalidation does not clear remote caches.

`/route-subtask` validates a written objective, constraints, relevant files, and acceptance criteria before session replacement. Pi’s `newSession.setup` writes a custom metadata entry in the child. The replacement router validates and acknowledges that entry during `session_start`. Only then does the command submit the specification as one literal user prompt. The child uses Pi’s normal system and tool configuration, a distinct session ID, and a cold local prefix. It inherits accrued parent task cost, invalid-accounting status, and observed protected paths, and adds the specification’s relevant files before routing its first request. It starts with fresh progress signals. Unrelated new sessions do not receive the handoff.

At startup, resume, or fork, the router rebuilds cold state from Pi’s selected raw branch. It counts assistant and compaction usage once, recovers protected tool paths, and applies an acknowledged subtask’s opening balance and relevant files once. Missing or invalid usage blocks routed admission. The branch balance does not reconcile concurrent branches or spending in a child with a reopened parent.

An invalid or unacknowledged handoff blocks child requests in all modes. Recover by reopening a valid parent and reissuing the command, or by starting an unrelated new session. Pi may already have replaced the parent before reporting the error. The tests use a Pi 1.8.0 SDK host that rebinds the replacement before delivery. Pi’s shipped interactive, print/JSON, and RPC hosts configure that ordering in source. Arbitrary SDK embeddings are unverified.

## Evidence boundary

The controlled Pi tests intercept transport. They verify lifecycle behavior without contacting providers. The frozen Harbor evaluation and earlier smoke records are preserved separately. The earlier successful smoke switch establishes feasibility for that run, while the frozen held-out Best arm recorded no successful switch. See RESULTS.md for historical outcomes.
