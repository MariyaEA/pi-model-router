"""Reconcile two historical tuning calls and the frozen pinned-A copier receipt."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TUNING = ROOT / "evidence/harbor-smoke/successful-switch.jsonl"


def reconcile(events, call_id):
    decision = next(row for row in events if row.get("callId") == call_id and row["type"] == "decision")
    usage = next(row for row in events if row.get("callId") == call_id and row["type"] == "usage")
    selected = decision["decision"]["selectedModel"]
    model = selected["provider"] + "/" + selected["id"]
    if usage["model"] != model or usage.get("stopReason") in (None, "error", "aborted"):
        raise ValueError("Historical observation does not match a successful forecast")
    rates = decision["pricing"][model]
    plan = decision["decision"]
    estimate = plan["economics"][plan["action"]]
    actual = usage["usage"]
    forecast_input = sum(estimate[key] for key in ("uncachedInputTokens", "cachedReadTokens", "cacheWriteTokens"))
    actual_input = sum(actual[key] for key in ("input", "cacheRead", "cacheWrite"))
    cold_forecast = (forecast_input * rates["inputPerMillion"] + estimate["outputTokens"] * rates["outputPerMillion"]) / 1e6
    cold_actual = (actual_input * rates["inputPerMillion"] + actual["output"] * rates["outputPerMillion"]) / 1e6
    repriced = sum(actual[field] * rates[rate_key] for field, rate_key in (
        ("input", "inputPerMillion"), ("cacheRead", "cachedReadPerMillion"),
        ("cacheWrite", "cacheWritePerMillion"), ("output", "outputPerMillion"),
    )) / 1e6
    signed = actual["cost"]["total"] - estimate["totalUsd"]
    return {
        "call_id": call_id, "model": model, "ttl_assumed_ms": rates["cacheTtlMs"],
        "stay_usd": plan["economics"]["stay"]["totalUsd"], "switch_usd": plan["economics"]["switch"]["totalUsd"],
        "forecast_usd": estimate["totalUsd"], "pi_reported_usd": actual["cost"]["total"],
        "signed_usd": signed, "absolute_usd": abs(signed),
        "volume_usd": cold_actual - cold_forecast,
        "cache_usd": (repriced - cold_actual) - (estimate["totalUsd"] - cold_forecast),
        "pricing_residual_usd": actual["cost"]["total"] - repriced,
        "observed_cache_read_tokens": actual["cacheRead"],
    }


def main():
    events = [json.loads(line) for line in TUNING.read_text().splitlines()]
    copier = ROOT / "traces/A/copier-org__copier-2646.jsonl"
    receipt = next(row for row in map(json.loads, copier.read_text().splitlines()) if row["type"] == "receipt")
    print(json.dumps({
        "historical_tuning": [reconcile(events, call) for call in (4, 5)],
        "frozen_pinned_A_copier": {
            "observed_switches": receipt["switches"],
            "pi_reported_usd": receipt["reportedCostUsd"],
            "uncached_same_transcript_counterfactual_usd": receipt["pinnedAEstimatedCostUsd"],
            "observed_routing_savings_usd": None,
        },
    }, indent=2))


if __name__ == "__main__":
    main()
