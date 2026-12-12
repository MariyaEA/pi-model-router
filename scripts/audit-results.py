"""Recompute held-out results from raw trial artifacts without modifying them."""
import argparse
import json
import math
import statistics
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FROZEN_COMMIT = "000e4fe5d8db9a78ec4ca31dc03d1608aba4758c"
BUCKETS = ("input", "cacheRead", "cacheWrite", "output")
CONFIGS = ("A", "B", "Best")
TASKS = (
    "nesquena__hermes-webui-330_interface", "pyinfra-dev__pyinfra-1679_interface",
    "copier-org__copier-2646", "olofk__fusesoc-776_interface", "sigma67__ytmusicapi-909_interface",
)


def read_json(path):
    return json.loads(path.read_text()) if path.is_file() else None


def read_trace(path):
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()] if path.is_file() else None


def observed_sum(values):
    observed = [value for value in values if value is not None]
    return sum(observed) if observed else None


def latency_stats(values):
    ordered = sorted(values)
    return {
        "samples": len(ordered),
        "median": statistics.median(ordered) if ordered else None,
        "p95_nearest_rank": ordered[math.ceil(.95 * len(ordered)) - 1] if ordered else None,
    }


def join_decisions(events, reward):
    calls = defaultdict(list)
    decisions = {}
    issues = []
    session = None
    for event in events:
        if event["type"] == "session_start":
            session = event.get("sessionId")
        if "callId" not in event:
            continue
        key = (event.get("sessionId", session), event["callId"])
        calls[key].append(event)
        if event["type"] == "decision":
            if key in decisions:
                raise ValueError(f"Duplicate decision {key}")
            decisions[key] = event
    linked = []
    for key, event in decisions.items():
        related = calls[key]
        usage = [item for item in related if item["type"] == "usage"]
        handoffs = [item for item in related if item["type"] == "provider_request"]
        if len(usage) > 1:
            issues.append(f"{key}: multiple usage records")
        planned = event["decision"]["selectedModel"]
        expected = planned["provider"] + "/" + planned["id"]
        if any(item.get("model") not in (None, expected) for item in handoffs + usage):
            issues.append(f"{key}: selected and observed model differ")
        if event["decision"]["action"] != "block" and not handoffs and not usage and not any(
            item["type"] in ("budget_or_policy_block", "turn_timeout") for item in related
        ):
            issues.append(f"{key}: decision has no recorded outcome")
        linked.append({
            "decision": event,
            "payload_handoffs": len(handoffs),
            "network_dispatch_confirmed": None,
            "terminal_assistant_events": len(usage),
            "successful_usage_events": sum(
                item.get("stopReason") not in (None, "error", "aborted")
                and item.get("usage") is not None for item in usage
            ),
            "related_events": [item for item in related if item is not event],
            "task_reward": reward,
        })
    return linked, issues


def trial(config, task, base, trace_path):
    reward_path = base / "verifier/reward.txt"
    reward = float(reward_path.read_text()) if reward_path.is_file() else None
    result = read_json(base / "result.json")
    if result and result.get("task_name", "").split("/")[-1] != task:
        raise ValueError(f"Trial task identity mismatch: {base}")
    if reward is not None and not math.isfinite(reward):
        raise ValueError(f"Invalid reward: {reward_path}")
    verifier_rewards = (result.get("verifier_result") or {}).get("rewards") if result else None
    if isinstance(verifier_rewards, dict) and "reward" in verifier_rewards and reward is not None and verifier_rewards["reward"] != reward:
        raise ValueError(f"Verifier reward mismatch: {base}")
    raw = read_trace(trace_path)
    events = raw or []
    usage_events = [event for event in events if event["type"] == "usage"]
    auxiliary = [event for event in events if event["type"] == "auxiliary_usage"]
    usage = [event["usage"] for event in usage_events + auxiliary if event.get("usage") is not None]
    tokens = {key: observed_sum([item.get(key) for item in usage]) for key in BUCKETS}
    cost = {key: observed_sum([(item.get("cost") or {}).get(key) for item in usage])
            for key in (*BUCKETS, "total")}
    denominator = sum(tokens[key] for key in BUCKETS[:3]) if all(tokens[key] is not None for key in BUCKETS[:3]) else None
    receipts = [event for event in events if event["type"] == "receipt"]
    receipt = receipts[-1] if receipts else None
    started_sessions = {event.get("sessionId") for event in events if event["type"] == "session_start"}
    receipt_sessions = {event.get("sessionId") for event in receipts}
    receipt_complete = bool(receipts) and started_sessions <= receipt_sessions and len(receipts) == len(receipt_sessions)
    decisions, issues = join_decisions(events, reward)
    receipt_cost = observed_sum([item.get("reportedCostUsd") for item in receipts])
    if receipt_complete and cost["total"] is not None and receipt_cost is not None and not math.isclose(
        receipt_cost, cost["total"], abs_tol=1e-10
    ):
        issues.append("Receipt cost differs from traced usage")
    by_model = defaultdict(list)
    for event in usage_events:
        if event.get("model") and event.get("usage"):
            by_model[event["model"]].append(event["usage"])
    rates = {}
    for model, items in by_model.items():
        rates[model] = {}
        for key in BUCKETS:
            token_sum = observed_sum([item.get(key) for item in items])
            cost_sum = observed_sum([item.get("cost", {}).get(key) for item in items])
            rates[model][key] = 1_000_000 * cost_sum / token_sum if token_sum and cost_sum is not None else None
    exception = ((result or {}).get("exception_info") or {}).get("exception_type")
    seconds = None
    if result and result.get("started_at") and result.get("finished_at"):
        seconds = (datetime.fromisoformat(result["finished_at"].replace("Z", "+00:00")) - datetime.fromisoformat(result["started_at"].replace("Z", "+00:00"))).total_seconds()
    latency = [event.get("providerLatencyMs", event.get("latencyMs")) for event in usage_events]
    waits = [event.get("waitMs") for event in events if event["type"] == "rate_limit_wait"]
    incomplete = raw is None or not receipt_complete or not usage or any(
        event.get("usage") is None for event in usage_events + auxiliary
    ) or any(item.get("missingUsage", 0) > 0 or item.get("usageAccountingIncomplete") for item in receipts) or bool(exception)
    return {
        "config": config, "task": task, "reward": reward, "result_available": result is not None,
        "trace_available": raw is not None, "trace_events": len(events) if raw is not None else None,
        "cost_coverage": "partial" if incomplete else "observed usage complete against receipt",
        "receipt": receipt, "receipts": receipts, "receipt_complete": receipt_complete,
        "tokens": tokens, "cost_usd": cost, "implied_reported_usd_per_million_by_model": rates,
        "cache_denominator": denominator, "cache_hit": tokens["cacheRead"] / denominator if denominator else None,
        "provider_latency_ms": latency_stats([value for value in latency if value is not None]),
        "pacing_wait_observations": len(waits) if raw is not None else None,
        "pacing_wait_ms": (observed_sum(waits) if waits else 0) if raw is not None else None,
        "wall_seconds": seconds, "terminal_outcome": exception or (
            ("verified_pass" if reward == 1 else "verified_zero_reward" if reward == 0 else "reward_recorded")
            if reward is not None else "unavailable"
        ),
        "provider_failures": sum(event["type"] == "provider_failure" for event in events) if raw is not None else None,
        "router_timeouts": sum(event["type"] == "turn_timeout" for event in events) if raw is not None else None,
        "switches": sum(item["switches"] for item in receipts) if receipt_complete and all(
            item.get("switches") is not None for item in receipts) else None,
        "model_usage_events": dict(Counter(event.get("model") for event in usage_events if event.get("model"))) if raw is not None else None,
        "effective_effort_usage_events": dict(Counter(event["effort"] for event in usage_events if event.get("effort"))) or None,
        "assistant_outcomes": dict(Counter(event["stopReason"] for event in usage_events if event.get("stopReason"))) if raw is not None else None,
        "decisions": decisions, "issues": issues,
        "_latencies": [value for value in latency if value is not None],
    }


def aggregate(rows):
    passed = sum(row["reward"] == 1 for row in rows)
    graded = sum(row["reward"] is not None for row in rows)
    costs = {key: observed_sum([row["cost_usd"][key] for row in rows]) for key in (*BUCKETS, "total")}
    tokens = {key: observed_sum([row["tokens"][key] for row in rows]) for key in BUCKETS}
    denominator = observed_sum([row["cache_denominator"] for row in rows])
    counts = Counter()
    efforts = Counter()
    for row in rows:
        counts.update(row["model_usage_events"] or {})
        efforts.update(row["effective_effort_usage_events"] or {})
    return {
        "expected": len(TASKS), "graded": graded, "passed": passed, "failed": graded - passed,
        "pass_rate": passed / graded if graded else None, "cost_usd": costs,
        "cost_per_pass": costs["total"] / passed if passed and costs["total"] is not None else None,
        "cost_coverage": "partial" if any(row["cost_coverage"] == "partial" for row in rows) or len(rows) != len(TASKS) else "observed usage complete against receipts",
        "tokens": tokens, "cache_denominator": denominator,
        "cache_hit": tokens["cacheRead"] / denominator if denominator and tokens["cacheRead"] is not None else None,
        "provider_latency_ms": latency_stats([value for row in rows for value in row["_latencies"]]),
        "pacing_wait_ms": observed_sum([row["pacing_wait_ms"] for row in rows]),
        "wall_trial_seconds": observed_sum([row["wall_seconds"] for row in rows]),
        "switches": sum(row["switches"] for row in rows) if rows and len(rows) == len(TASKS)
        and all(row["switches"] is not None for row in rows) else None,
        "provider_failures": observed_sum([row["provider_failures"] for row in rows]),
        "agent_timeouts": sum(row["terminal_outcome"] == "AgentTimeoutError" for row in rows),
        "trace_coverage": sum(row["trace_available"] for row in rows),
        "receipt_coverage": sum(row["receipt_complete"] for row in rows),
        "model_usage_events": dict(counts),
        "effective_effort_usage_events": dict(efforts) or None,
    }


def report(runs, traces=None, allow_partial=False):
    manifest = read_json(ROOT / "benchmarks/heldout.json")
    if tuple(manifest["tasks"]) != TASKS or tuple(manifest["configurations"]) != CONFIGS:
        raise ValueError("Held-out manifest differs from frozen task IDs or arms")
    arms = {path.name for path in runs.iterdir() if path.is_dir()}
    if arms - set(CONFIGS) or (not allow_partial and arms != set(CONFIGS)):
        raise ValueError(f"Unexpected or missing configurations: {sorted(arms)}")
    if traces:
        trace_arms = {path.name for path in traces.iterdir() if path.is_dir() and path.name != "decisions"}
        if trace_arms - set(CONFIGS) or (not allow_partial and trace_arms != set(CONFIGS)):
            raise ValueError(f"Unexpected or missing trace configurations: {sorted(trace_arms)}")
    result = {"provenance": {"kind": "frozen" if traces else "external Harbor run",
                            "evaluated_commit": FROZEN_COMMIT if traces else None}, "arms": {}}
    if not traces:
        launch = read_json(runs / "provenance.json")
        result["provenance"]["launch_manifest"] = launch
        if launch and launch.get("model_pool") == "recovery":
            if launch.get("evaluation_kind") != "recovery_diagnostic":
                raise ValueError("Recovery held-out results require diagnostic provenance")
            result["provenance"]["kind"] = "recovery diagnostic (not official evaluation)"
    for config in CONFIGS:
        rows = {}
        bases = sorted(path for path in (runs / config).glob("*") if path.is_dir())
        for base in bases:
            record = read_json(base / "result.json")
            task = base.name if traces else (record or {}).get("task_name", "").split("/")[-1]
            if task not in TASKS or task in rows:
                raise ValueError(f"Extra, unidentified or duplicate trial: {config}/{base.name}")
            trace_path = traces / config / f"{task}.jsonl" if traces else base / "artifacts/tmp/router-trace.jsonl"
            rows[task] = trial(config, task, base, trace_path)
            receipt = rows[task]["receipt"]
            if not traces and receipt and receipt.get("modelPool") == "recovery" and (
                not launch or launch.get("model_pool") != "recovery"
            ):
                raise ValueError("Recovery receipt requires a recovery diagnostic launch manifest")
            if not traces and launch and launch.get("model_pool") == "recovery":
                if receipt is not None and receipt.get("modelPool") != "recovery":
                    rows[task]["issues"].append("Receipt does not confirm recovery pool")
                if (rows[task]["cost_usd"]["total"] or 0) > 0:
                    rows[task]["issues"].append("Recovery returned nonzero reported cost")
        if traces:
            extra = {path.stem for path in (traces / config).glob("*.jsonl")} - set(rows)
            if extra:
                raise ValueError(f"Extra traces in {config}: {sorted(extra)}")
        missing = [task for task in TASKS if task not in rows]
        if missing and not allow_partial:
            raise ValueError(f"Missing trials in {config}: {missing}")
        ordered = [rows[task] for task in TASKS if task in rows]
        summary = aggregate(ordered)
        for row in ordered:
            del row["_latencies"]
        result["arms"][config] = {"summary": summary, "tasks": ordered, "missing_tasks": missing}
    result["registry_rate_snapshots"] = next((
        link["decision"]["pricing"] for row in result["arms"]["Best"]["tasks"]
        for link in row["decisions"] if link["decision"].get("pricing")
    ), None)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jobs", type=Path, help="read a separate A/B/Best Harbor jobs directory")
    parser.add_argument("--allow-partial", action="store_true")
    parser.add_argument("--summary", action="store_true")
    parser.add_argument("--verify", action="store_true", help="fail on trace reconciliation issues")
    args = parser.parse_args()
    data = report(args.jobs or ROOT / "runs", None if args.jobs else ROOT / "traces", args.allow_partial)
    if args.verify:
        issues = [f"{row['config']}/{row['task']}: {issue}"
                  for arm in data["arms"].values() for row in arm["tasks"] for issue in row["issues"]]
        if issues:
            raise SystemExit("\n".join(issues))
    if args.summary:
        for config, arm in data["arms"].items():
            print(json.dumps({"config": config, **arm["summary"], "missing_tasks": arm["missing_tasks"]}))
    else:
        print(json.dumps(data, indent=2))


if __name__ == "__main__":
    main()
