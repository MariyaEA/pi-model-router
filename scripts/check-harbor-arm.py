"""Stop a sequential rerun after incomplete trial artifacts or provider failures."""
import json
from pathlib import Path
import sys


def main(directory, expected):
    root = Path(directory)
    trials = sorted(path for path in root.iterdir() if path.is_dir())
    if len(trials) != expected:
        raise ValueError(f"STOP: expected {expected} trials in {root}, found {len(trials)}")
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
        if any(event["type"] in ("provider_failure", "turn_timeout", "invalid_usage",
                                 "budget_or_policy_block") for event in events):
            raise ValueError(f"STOP: inspect provider/policy failure in {trace}")
        if not any(event["type"] == "receipt" for event in events):
            raise ValueError(f"STOP: missing receipt in {trace}")
    if expected == 5:
        manifest = json.loads((Path(__file__).resolve().parents[1] / "benchmarks/heldout.json").read_text())
        if {identity.split("/")[-1] for identity in identities} != set(manifest["tasks"]):
            raise ValueError("STOP: arm does not match the held-out manifest")
    print(f"Verified {expected} trial artifact sets in {root}")


if __name__ == "__main__":
    main(sys.argv[1], int(sys.argv[2]))
