"""Reconcile two historical tuning calls, derive switch break-evens, and show the frozen pinned-A receipt."""
import json
import math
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
        "forecast_tokens": {"input": forecast_input, "output": estimate["outputTokens"]},
        "reported_tokens": {"input": actual_input, "cache_read": actual["cacheRead"], "output": actual["output"]},
        "volume_split_usd": {
            "input": (actual_input - forecast_input) * rates["inputPerMillion"] / 1e6,
            "output": (actual["output"] - estimate["outputTokens"]) * rates["outputPerMillion"] / 1e6,
        },
    }


def break_even(pricing, frontier, economy):
    """Warm frontier stay versus cold economy switch, per the estimator's formulas (implicit caching)."""
    f, e = pricing[frontier], pricing[economy]
    read_gap = e["inputPerMillion"] - f["cachedReadPerMillion"]      # prefix: economy uncached vs frontier cached
    input_gap = f["inputPerMillion"] - e["inputPerMillion"]          # new tokens
    output_gap = f["outputPerMillion"] - e["outputPerMillion"]
    prefix = 60_000
    premium = 1.25
    def threshold(switch_prefix_rate):
        return prefix * (switch_prefix_rate - f["cachedReadPerMillion"]) / output_gap
    plain = threshold(e["inputPerMillion"])
    hypothetical = threshold(e["inputPerMillion"] * premium)
    return {
        "rates_per_million": {"frontier": f, "economy": e},
        "closed_form": f"switch pays when P < {input_gap / read_gap:g}n + {output_gap / read_gap:g}o "
                       "(P warm prefix, n new tokens, o output tokens; same o on both models)",
        "example_60000_prefix_no_new_tokens": {
            "warm_stay_input_usd": prefix * f["cachedReadPerMillion"] / 1e6,
            "cold_switch_input_usd": prefix * e["inputPerMillion"] / 1e6,
            "continuous_output_threshold": plain, "minimum_whole_output_tokens": math.floor(plain) + 1,
        },
        "hypothetical_1_25x_economy_write_premium": {
            "cold_switch_input_usd": prefix * e["inputPerMillion"] * premium / 1e6,
            "continuous_output_threshold": hypothetical, "minimum_whole_output_tokens": math.floor(hypothetical) + 1,
            "note": "Not a registry tariff: both pinned registry write rates are 0. Sensitivity only.",
        },
    }


def main():
    events = [json.loads(line) for line in TUNING.read_text().splitlines()]
    copier = ROOT / "traces/A/copier-org__copier-2646.jsonl"
    receipt = next(row for row in map(json.loads, copier.read_text().splitlines()) if row["type"] == "receipt")
    pricing = next(row["pricing"] for row in events if row["type"] == "decision")
    print(json.dumps({
        "historical_tuning": [reconcile(events, call) for call in (4, 5)],
        "break_even_frozen_registry_rates": break_even(pricing, "google/gemini-3.5-flash", "groq/openai/gpt-oss-20b"),
        "frozen_pinned_A_copier": {
            "observed_switches": receipt["switches"],
            "pi_reported_usd": receipt["reportedCostUsd"],
            "uncached_same_transcript_counterfactual_usd": receipt["pinnedAEstimatedCostUsd"],
            "note": "Policy 1.0.0 receipt: every input token priced uncached at A's rate, so it exceeds A's own reported cost.",
            "observed_routing_savings_usd": None,
        },
    }, indent=2))


if __name__ == "__main__":
    main()
