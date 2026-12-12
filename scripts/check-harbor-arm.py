"""Stop a sequential rerun after incomplete trial artifacts or provider failures."""
import json
from pathlib import Path
import sys

# Any of these router trace events stops the sequence before the next arm.
STOP_EVENTS = frozenset({
    "provider_failure", "turn_timeout", "invalid_usage", "historical_usage_invalid",
    "budget_or_policy_block", "tool_policy_block", "subtask_initialization_failed",
})


def main(directory, expected):
    root = Path(directory)
    trials = sorted(path for path in root.iterdir() if path.is_dir())
    if len(trials) != expected:
        raise ValueError(f"STOP: expected {expected} trials in {root}, found {len(trials)}")
    launch_path = root.parent / "provenance.json"
    launch = json.loads(launch_path.read_text()) if launch_path.is_file() else {}
    identities = set()
    for trial in trials:
        result = json.loads((trial / "result.json").read_text())
        identity = result.get("task_name")
        if not identity or identity in identities:
            raise ValueError(f"STOP: invalid or duplicate task identity in {trial.name}")
        identities.add(identity)
        exception = (result.get("exception_info") or {}).get("exception_type")
        if exception:
            raise ValueError(f"STOP: {trial.name}: {exception}")
        reward = trial / "verifier/reward.txt"
        trace = trial / "artifacts/tmp/router-trace.jsonl"
        if not reward.is_file() or not trace.is_file() or result.get("reward_valid") is False:
            raise ValueError(f"STOP: incomplete reward or trace: {trial.name}")
        events = [json.loads(line) for line in trace.read_text().splitlines()]
        if any(event["type"] in STOP_EVENTS for event in events):
            raise ValueError(f"STOP: inspect provider/policy failure in {trace}")
        receipts = [event for event in events if event["type"] == "receipt"]
        if not receipts:
            raise ValueError(f"STOP: missing receipt in {trace}")
        recovery = launch.get("model_pool") == "recovery" or any(
            receipt.get("modelPool") == "recovery" for receipt in receipts)
        if recovery and any(
            receipt.get("modelPool") != "recovery" or receipt.get("reportedCostUsd") != 0 for receipt in receipts
        ):
            raise ValueError(f"STOP: recovery pool or zero cost not confirmed in {trace}")
    if expected == 5:
        manifest = json.loads((Path(__file__).resolve().parents[1] / "benchmarks/heldout.json").read_text())
        if {identity.split("/")[-1] for identity in identities} != set(manifest["tasks"]):
            raise ValueError("STOP: arm does not match the held-out manifest")
    print(f"Verified {expected} trial artifact sets in {root}")


if __name__ == "__main__":
    main(sys.argv[1], int(sys.argv[2]))
