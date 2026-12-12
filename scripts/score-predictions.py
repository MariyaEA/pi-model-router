"""Score the original predictions under each recorded interpretation without imputing outcomes."""
import argparse
import hashlib
import itertools
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def score(predictions):
    for row in predictions:
        if not 0 <= row["probability"] <= 1 or row["outcome"] not in (0, 1, None):
            raise ValueError("Invalid prediction probability or outcome")
    resolved = [row for row in predictions if row["outcome"] is not None]
    unresolved = [row for row in predictions if row["outcome"] is None]
    numerator = sum((row["probability"] - row["outcome"]) ** 2 for row in resolved)
    possibilities = []
    for labels in itertools.product((0, 1), repeat=len(unresolved)):
        contribution = sum((row["probability"] - label) ** 2 for row, label in zip(unresolved, labels))
        possibilities.append({
            "assumed_outcomes": dict(zip((row["id"] for row in unresolved), labels)),
            "full_set_brier": (numerator + contribution) / len(predictions),
        })
    return {
        "resolved": len(resolved), "total": len(predictions),
        "resolved_subset_brier": numerator / len(resolved) if resolved else None,
        "definitive_full_set_brier": numerator / len(predictions) if not unresolved else None,
        "full_set_bounds": [
            min(row["full_set_brier"] for row in possibilities),
            max(row["full_set_brier"] for row in possibilities),
        ],
        "conditional_scenarios": possibilities,
    }


def rows(adjudication, interpretation, p3_unresolved=False):
    out = []
    for row in adjudication["predictions"]:
        outcome = row["outcomes"][interpretation]["value"]
        if p3_unresolved and row["id"] == 3:
            outcome = None
        out.append({"id": row["id"], "probability": row["probability"], "outcome": outcome})
    return out


if __name__ == "__main__":
    adjudication = json.loads((ROOT / "prediction-adjudication.json").read_text())
    source = (ROOT / "PREDICTIONS.md").read_bytes()
    if hashlib.sha256(source).hexdigest() != adjudication["predictions_sha256"]:
        raise SystemExit("Original prediction text does not match adjudication provenance")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--p3-unresolved", action="store_true", help="show sensitivity to a narrower P3 mechanism")
    args = parser.parse_args()
    print(json.dumps({
        name: {"primary": meta["primary"], **score(rows(adjudication, name, args.p3_unresolved))}
        for name, meta in adjudication["interpretations"].items()
    }, indent=2))
