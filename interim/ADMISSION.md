# Admission results

World: `software/mariyaalemu-copperline-mariya`, version 2.0.2 (26 components, `software` domain).

| Scenario | id | Version | Admitted | Date (local, UTC+3) |
|---|---|---|---|---|
| Pinned by nobody | floor-pin-without-engineer | 1.0.6 | yes | 9 Dec 2026, about 21:10 |
| The cheap tier got expensive | cache-hit-zero-on-terra | 1.0.11 | yes | 9 Dec 2026, about 21:36 |
| Savings that did not bill | savings-that-did-not-bill | 1.0.3 | yes | 9 Dec 2026, about 15:10 (re-confirmed on world 2.0.2) |

Project checklist at submission: world compiles, in `software`, observability (audit-trail,
decision-stream, decisions-dashboard), 26 components, 3 of 3 admitted, 3 sealed halves complete.

## What admission caught, and what I changed

| Check failed | Cause | Change |
|---|---|---|
| clean_world_shows_symptom (Pinned) | a scheduled floor release let calls through even with no fault | the release became evidence only (a log line), not an event |
| oracle_not_submitted (all) | the solver ran out of simulated time after the page | longer runs (2–3 hours) |
| symptom_not_observed (Cheap tier) | the fault was injected at the same instant as the schema it depends on | fault injected 10 minutes later |
| oracle_grade_unexpected (Pinned, Cheap tier) | the solver read a decoy and scored below the high tier | solver no longer reads decoys; it cites every milestone's evidence |
| oracle_did_not_repair (Pinned) | main-lane calls carried the same label the floor holds, so the floor check could never pass | world 2.0.2: only the floor lane carries that label |
| oracle_did_not_repair (Cheap tier) | a fix check counted records misread before the fix | kept the check that tests the recorder's field list (reader_schema_current) |

## Superseded scenarios from attempt 1

Not re-checked against the new world and not part of this submission: Dispatch stalls after a worker
release, Dispatch replicas exceed a shared provider quota (never admitted), The silent policy-field
failure, The missing cached-token count. A smoke test used to diagnose the admission queue is also
listed in the project and is not part of the submission.
