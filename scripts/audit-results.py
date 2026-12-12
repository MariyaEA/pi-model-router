"""Recompute held-out results from raw trial artifacts without modifying them."""
import argparse
import hashlib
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

RECONCILIATION = ROOT / "evidence/results-integrity/frozen-call-reconciliation.jsonl"
HARBOR_FIELDS = ("n_input_tokens", "n_cache_tokens", "n_output_tokens", "cost_usd")


def read_json(path):
    return json.loads(path.read_text()) if path.is_file() else None


def read_trace(path):
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()] if path.is_file() else None


def observed_sum(values):
    observed = [value for value in values if value is not None]
    return sum(observed) if observed else None


def cache_reason(denominator):
    if denominator == 0:
        return "0 recorded input tokens"
    return "input totals unavailable" if denominator is None else None


def latency_stats(values):
    ordered = sorted(values)
    return {
        "samples": len(ordered),
        "median": statistics.median(ordered) if ordered else None,
        "p95_nearest_rank": ordered[math.ceil(.95 * len(ordered)) - 1] if ordered else None,
        "undefined_reason": None if ordered else "empty latency sample",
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


def project_events(path, journal):
    """Keep event order and numeric evidence. Omit prompts, content, paths and IDs."""
    projected = []
    for line, text in enumerate(path.read_text().splitlines(), 1):
        if not text.strip():
            continue
        event = json.loads(text)
        kind = event["type"]
        item = {"line": line, "type": kind}
        message = event.get("message") or {}
        if kind == ("message" if journal else "message_end"):
            item["role"] = message["role"]
            if message["role"] == "assistant":
                item.update(model=f'{message["provider"]}/{message["model"]}', stop=message["stopReason"],
                            usage=message["usage"])
        if journal and kind == "model_change":
            item["model"] = f'{event["provider"]}/{event["modelId"]}'
        if journal and kind == "thinking_level_change":
            item["level"] = event["thinkingLevel"]
        if kind == "tool_execution_start":
            item["tool"] = event["toolName"]
        projected.append(item)
    return projected


def extract_reconciliation(jobs):
    """Regenerate the sanitized JSONL using the original local Harbor job directory."""
    for config in CONFIGS:
        bases = {}
        for path in (jobs / config).glob("*/result.json"):
            task = read_json(path)["task_name"].split("/")[-1]
            if task in bases:
                raise ValueError(f"Duplicate Harbor trial {config}/{task}")
            bases[task] = path.parent
        if set(bases) != set(TASKS):
            raise ValueError(f"Expected all frozen trials in {config}")
        for task in TASKS:
            base = bases[task]
            journal, = (base / "agent/pi/sessions").glob("*.jsonl")
            runtime = base / "agent/pi.txt"
            trajectory = base / "agent/trajectory.json"
            harbor = base / "result.json"
            trace = base / "artifacts/tmp/router-trace.jsonl"
            if (read_json(harbor) != read_json(ROOT / "runs" / config / task / "result.json")
                    or trace.read_bytes() != (ROOT / "traces" / config / f"{task}.jsonl").read_bytes()):
                raise ValueError(f"{config}/{task}: local artifacts differ from frozen results")
            sources = {}
            for name, path in (("journal", journal), ("runtime", runtime), ("trajectory", trajectory),
                               ("harbor", harbor), ("trace", trace)):
                sources[name] = {"path": str(path.relative_to(jobs)), "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}
            data = read_json(trajectory)
            yield {
                "config": config, "task": task, "sources": sources,
                "journal": project_events(journal, True), "runtime": project_events(runtime, False),
                "trajectory": [{"pointer": f"/steps/{i}/metrics", "metrics": step["metrics"]}
                               for i, step in enumerate(data["steps"]) if step.get("metrics") is not None],
                "trajectory_totals": data["final_metrics"],
                "harbor": {key: read_json(harbor)["agent_result"][key] for key in HARBOR_FIELDS},
            }


def reconcile_trial(row, evidence, events, result):
    """Cross-check existing frozen evidence before treating the observations as reconciled."""
    label = f"{row['config']}/{row['task']}"

    def require(condition, detail):
        if not condition:
            raise ValueError(f"{label}: {detail}")

    def assistant(records):
        return [(item["model"], item["stop"], item["usage"])
                for item in records if item.get("role") == "assistant"]

    journal, runtime = evidence["journal"], evidence["runtime"]
    for name, records in (("journal", journal), ("runtime", runtime)):
        require([item["line"] for item in records] == list(range(1, len(records) + 1)),
                f"missing or reordered {name} lines")
    traced = [(item["model"], item["stopReason"], item["usage"]) for item in events if item["type"] == "usage"]
    require(bool(traced) and assistant(journal) == traced == assistant(runtime), "assistant observations differ")
    handoffs = [item["callId"] for item in events if item["type"] == "provider_request"]
    require(handoffs == [item["callId"] for item in events if item["type"] == "usage"]
            and sum(item["type"] == "turn_start" for item in runtime) == len(traced),
            "recorded turns, handoffs and terminal usage differ")
    require(not any(item["type"] in ("usage", "compaction", "branch_summary") for item in journal),
            "unexpected auxiliary journal record")
    require(not any(item["type"] == "auxiliary_usage" for item in events), "unexpected auxiliary trace record")

    def check_metrics(metrics, usage, prefix=""):
        expected = {
            "prompt_tokens": sum(item["input"] + item["cacheRead"] + item["cacheWrite"] for item in usage),
            "completion_tokens": sum(item["output"] for item in usage),
            "cached_tokens": sum(item["cacheRead"] for item in usage),
        }
        for key, value in expected.items():
            require(metrics[prefix + key] == value, f"trajectory {prefix}{key} differs")
        require(metrics["extra"]["cache_write_tokens"] == sum(item["cacheWrite"] for item in usage),
                "trajectory cache writes differ")
        total = sum(item["cost"]["total"] for item in usage)
        reported = metrics.get(prefix + "cost_usd")
        require((reported is None and total == 0) or
                (reported is not None and math.isclose(reported, total, abs_tol=1e-12)), "trajectory cost differs")

    updates = evidence["trajectory"]
    require(len(updates) == len(traced), "trajectory usage count differs")
    for update, (_, _, usage) in zip(updates, traced):
        check_metrics(update["metrics"], [usage])
    check_metrics(evidence["trajectory_totals"], [usage for _, _, usage in traced], "total_")
    harbor = evidence["harbor"]
    require(harbor == {key: result["agent_result"][key] for key in HARBOR_FIELDS}, "Harbor extract differs")
    t, c = row["tokens"], row["cost_usd"]
    require([harbor[key] for key in HARBOR_FIELDS[:3]] ==
            [t["input"] + t["cacheRead"] + t["cacheWrite"], t["cacheRead"], t["output"]], "Harbor token totals differ")
    require((harbor["cost_usd"] is None and c["total"] == 0) or
            (harbor["cost_usd"] is not None and math.isclose(harbor["cost_usd"], c["total"], abs_tol=1e-12)),
            "Harbor cost differs")
    row["reconciled_completed_calls"] = len(traced)
    row["cost_coverage"] = "reconciled recorded Pi calls"

    if row["switches"] is None:
        # This reconstruction is specific to the frozen B timeout and its preserved event boundary.
        runner_model = result["config"]["agent"]["model_name"]
        require(
            (row["config"], row["task"]) == ("B", TASKS[1])
            and row["terminal_outcome"] == "AgentTimeoutError" and not row["receipts"]
            and runner_model == "groq/openai/gpt-oss-20b"
            and [item["model"] for item in journal if item["type"] == "model_change"] == [runner_model]
            and [item["type"] for item in journal] == ["session", "model_change", "thinking_level_change",
                                                        "message", "message", "message"]
            and [item["type"] for item in runtime] == [
                "session", "agent_start", "turn_start", "message_start", "message_end", "message_start",
                "message_end", "message_start", "message_end", "tool_execution_start"]
            and runtime[-1]["tool"] == "bash"
            and [item["type"] for item in events] == ["session_start", "routing_disabled", "context",
                                                     "provider_request", "usage"]
            and events[0]["enabled"] is False and events[1]["model"] == runner_model
            and traced[0][:2] == (runner_model, "toolUse"),
            "cannot reconstruct zero router switches from the frozen disabled run",
        )
        row["switches"] = 0
        row["switch_count_source"] = "reconstructed from frozen disabled routing and recorded Pi session"


def trial(config, task, base, trace_path, evidence=None):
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
    successful_latency = [event.get("providerLatencyMs", event.get("latencyMs")) for event in usage_events
                          if event.get("stopReason") not in (None, "error", "aborted")]
    models_in_order = [event.get("model") for event in usage_events if event.get("model")]
    observed_model_changes = sum(a != b for a, b in zip(models_in_order, models_in_order[1:]))
    waits = [event.get("waitMs") for event in events if event["type"] == "rate_limit_wait"]
    incomplete = raw is None or not receipt_complete or not usage or any(
        event.get("usage") is None for event in usage_events + auxiliary
    ) or any(item.get("missingUsage", 0) > 0 or item.get("usageAccountingIncomplete") for item in receipts) or bool(exception)
    row = {
        "config": config, "task": task, "reward": reward, "result_available": result is not None,
        "trace_available": raw is not None, "trace_events": len(events) if raw is not None else None,
        "cost_coverage": "partial" if incomplete else "observed usage complete against receipt",
        "receipt": receipt, "receipts": receipts, "receipt_complete": receipt_complete,
        "tokens": tokens, "cost_usd": cost, "implied_reported_usd_per_million_by_model": rates,
        "cache_denominator": denominator, "cache_hit": tokens["cacheRead"] / denominator if denominator else None,
        "provider_latency_ms": latency_stats([value for value in latency if value is not None]),
        "provider_latency_ms_successful": latency_stats([value for value in successful_latency if value is not None]),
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
        "observed_model_changes": observed_model_changes if raw is not None else None,
        "model_usage_events": dict(Counter(event.get("model") for event in usage_events if event.get("model"))) if raw is not None else None,
        "effective_effort_usage_events": dict(Counter(event["effort"] for event in usage_events if event.get("effort"))) or None,
        "assistant_outcomes": dict(Counter(event["stopReason"] for event in usage_events if event.get("stopReason"))) if raw is not None else None,
        "decisions": decisions, "issues": issues,
        "_latencies": [value for value in latency if value is not None],
        "_successful_latencies": [value for value in successful_latency if value is not None],
    }
    row["switch_count_source"] = "shutdown receipt" if row["switches"] is not None else "incomplete receipt evidence"
    row["reconciled_completed_calls"] = None
    row["provider_billing_verified"] = False
    row["cache_hit_undefined_reason"] = cache_reason(denominator)
    row["cost_per_pass_components_usd"] = cost_per_pass(cost, None if reward is None else int(reward == 1))
    row["cost_per_pass_inputs"] = {"numerators_usd": cost, "passed_tasks": None if reward is None else int(reward == 1)}
    if evidence is not None:
        if not trace_path.is_file() or hashlib.sha256(trace_path.read_bytes()).hexdigest() != evidence["sources"]["trace"]["sha256"]:
            raise ValueError(f"{config}/{task}: frozen trace source digest differs")
        if hashlib.sha256((base / "result.json").read_bytes()).hexdigest() != evidence["sources"]["harbor"]["sha256"]:
            raise ValueError(f"{config}/{task}: frozen Harbor source digest differs")
        reconcile_trial(row, evidence, events, result)
    return row


def cost_per_pass(costs, passed):
    """Cost per passed task by component; undefined (None), never zero, when no task passed."""
    labels = {"cached_input": "cacheRead", "uncached_input": "input", "cache_write": "cacheWrite",
              "output": "output", "total": "total"}
    if not passed:
        return {"undefined_reason": "0 passed tasks" if passed == 0 else "missing rewards",
                **{name: None for name in labels}}
    return {"undefined_reason": None, **{name: None if costs[key] is None else costs[key] / passed
                                        for name, key in labels.items()}}


def wall_stats(values):
    observed = [value for value in values if value is not None]
    return {"tasks": len(observed), "sum": sum(observed) if observed else None,
            "mean": statistics.mean(observed) if observed else None,
            "median": statistics.median(observed) if observed else None}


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
        "cost_per_pass_components_usd": cost_per_pass(costs, passed if graded else None),
        "cost_per_pass_inputs": {"numerators_usd": costs, "passed_tasks": passed if graded else None},
        "pricing_basis": "Pi registry list prices applied to provider-reported tokens; paid prices unverified",
        "cost_coverage": "partial" if any(row["cost_coverage"] == "partial" for row in rows) or len(rows) != len(TASKS) else "observed usage complete against receipts",
        "tokens": tokens, "cache_denominator": denominator,
        "cache_hit": tokens["cacheRead"] / denominator if denominator and tokens["cacheRead"] is not None else None,
        "cache_hit_undefined_reason": cache_reason(denominator),
        "provider_latency_ms": latency_stats([value for row in rows for value in row["_latencies"]]),
        "provider_latency_ms_successful": latency_stats([value for row in rows for value in row["_successful_latencies"]]),
        "pacing_wait_ms": observed_sum([row["pacing_wait_ms"] for row in rows]),
        "wall_trial_seconds": observed_sum([row["wall_seconds"] for row in rows]),
        "wall_seconds_per_task": wall_stats([row["wall_seconds"] for row in rows]),
        "switches": sum(row["switches"] for row in rows) if rows and len(rows) == len(TASKS)
        and all(row["switches"] is not None for row in rows) else None,
        "observed_model_changes": observed_sum([row["observed_model_changes"] for row in rows]),
        "receipts_missing": sum(not row["receipt_complete"] for row in rows),
        "provider_failures": observed_sum([row["provider_failures"] for row in rows]),
        "agent_timeouts": sum(row["terminal_outcome"] == "AgentTimeoutError" for row in rows),
        "trace_coverage": sum(row["trace_available"] for row in rows),
        "receipt_coverage": sum(row["receipt_complete"] for row in rows),
        "switch_reconstruction_coverage": sum(row["switch_count_source"].startswith("reconstructed") for row in rows),
        "usage_reconciliation_coverage": sum(row["reconciled_completed_calls"] is not None for row in rows),
        "reconciled_completed_calls": observed_sum([row["reconciled_completed_calls"] for row in rows]),
        "provider_billing_verified": False,
        "model_usage_events": dict(counts),
        "effective_effort_usage_events": dict(efforts) or None,
    }


def report(runs, traces=None, allow_partial=False, reconciliation_path=RECONCILIATION):
    reconciled = {}
    if traces and traces.resolve() == ROOT / "traces" and runs.resolve() == ROOT / "runs":
        extracts = read_trace(reconciliation_path)
        if not extracts:
            raise ValueError("Missing frozen reconciliation evidence")
        reconciled = {(item["config"], item["task"]): item for item in extracts}
        if len(extracts) != len(reconciled) or set(reconciled) != {(a, t) for a in CONFIGS for t in TASKS}:
            raise ValueError("Expected one reconciliation extract per frozen trial")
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
            rows[task] = trial(config, task, base, trace_path, reconciled.get((config, task)))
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
            del row["_successful_latencies"]
        result["arms"][config] = {"summary": summary, "tasks": ordered, "missing_tasks": missing}
    result["registry_rate_snapshots"] = next((
        link["decision"]["pricing"] for row in result["arms"]["Best"]["tasks"]
        for link in row["decisions"] if link["decision"].get("pricing")
    ), None)
    return result


def money(value):
    if value is None:
        return "Unavailable"
    text = f"{value:.10f}".rstrip("0").rstrip(".")
    return text if text not in ("", "-0") else "0"


def lower_bound(value, partial):
    return f"≥{value}" if partial and value != "Unavailable" else value


def tokens_cell(cost, tokens, partial=False):
    if cost is None or tokens is None:
        return "Unavailable — missing usage"
    return f"{lower_bound(money(cost), partial)} ({lower_bound(f'{tokens:,}', partial)})"


def cache_hit_cell(value, denominator, partial):
    if value is None:
        return "Undefined — 0 recorded input tokens (0/0)" if denominator == 0 else "Unavailable — missing input totals"
    return f"{value:.7%}" + (" observed" if partial else "")


def latency_cell(stats, partial=False, successful=False):
    if not stats["samples"]:
        return "No successful calls (n=0)" if successful else "No recorded latency samples (n=0)"
    return f"{stats['median']:g} / {stats['p95_nearest_rank']:g} (n={stats['samples']})" + (" observed" if partial else "")


def switches_cell(item, receipt_known, receipts_missing, reconstructed=0):
    if receipt_known is not None:
        return str(receipt_known) + (f" ({reconstructed} reconstructed)" if reconstructed else "")
    observed = "model changes unavailable" if item is None else f"{item} model changes observed"
    return f"Unattested final count ({receipts_missing} missing receipts; {observed})"


def per_pass_cell(costs, passed, partial):
    if passed == 0:
        numerator = lower_bound(money(costs["total"]), partial)
        return f"Undefined — 0 passes (USD {numerator} / 0)"
    if passed is None:
        return "Unavailable — missing reward"
    parts = cost_per_pass(costs, passed)
    return " / ".join(money(parts[k]) for k in ("cached_input", "uncached_input", "cache_write", "output", "total"))


def markdown_table(data):
    """The primary RESULTS.md table, generated only from the audited report."""
    head = ("| Arm | Task | Pass | Cached input USD (tokens) | Uncached input USD (tokens) | Cache write USD (tokens) "
            "| Output USD (tokens) | Total USD | Cost per pass | Cache hit "
            "| All calls median / p95 ms | Successful calls median / p95 ms | Wall-clock s | Switches | Traces / receipts |")
    lines = [head, "|" + "---|" * 15]
    for config, arm in data["arms"].items():
        for row in arm["tasks"]:
            partial = row["cost_coverage"] == "partial"
            t, c = row["tokens"], row["cost_usd"]
            passed = None if row["reward"] is None else int(row["reward"] == 1)
            lines.append(" | ".join([
                f"| {config}", f"`{row['task']}`", f"{passed}/1" if passed is not None else "Unavailable — missing reward",
                tokens_cell(c["cacheRead"], t["cacheRead"], partial), tokens_cell(c["input"], t["input"], partial),
                tokens_cell(c["cacheWrite"], t["cacheWrite"], partial), tokens_cell(c["output"], t["output"], partial),
                lower_bound(money(c["total"]), partial), per_pass_cell(c, passed, partial),
                cache_hit_cell(row["cache_hit"], row["cache_denominator"], partial),
                latency_cell(row["provider_latency_ms"], partial), latency_cell(row["provider_latency_ms_successful"], partial, True),
                "Unavailable — missing trial timestamps" if row["wall_seconds"] is None else f"{row['wall_seconds']:.6f}",
                switches_cell(row["observed_model_changes"], row["switches"], 0 if row["receipt_complete"] else 1,
                              int(row["switch_count_source"].startswith("reconstructed"))),
                f"{int(row['trace_available'])}/1 / {int(row['receipt_complete'])}/1",
            ]) + " |")
        s = arm["summary"]
        t, c, w = s["tokens"], s["cost_usd"], s["wall_seconds_per_task"]
        partial = s["cost_coverage"] == "partial"
        wall = (f"mean {w['mean']:.6f} / median {w['median']:.6f} (sum {w['sum']:.6f}, n={w['tasks']})"
                if w["tasks"] else "Unavailable — missing trial timestamps")
        lines.append(" | ".join([
            f"| **{config}**", f"**{s['expected']} tasks**", f"**{s['passed']}/{s['graded']} graded**",
            tokens_cell(c["cacheRead"], t["cacheRead"], partial), tokens_cell(c["input"], t["input"], partial),
            tokens_cell(c["cacheWrite"], t["cacheWrite"], partial), tokens_cell(c["output"], t["output"], partial),
            f"**{lower_bound(money(c['total']), partial)}**", per_pass_cell(c, s["passed"] if s["graded"] else None, partial),
            cache_hit_cell(s["cache_hit"], s["cache_denominator"], partial),
            latency_cell(s["provider_latency_ms"], partial), latency_cell(s["provider_latency_ms_successful"], partial, True),
            wall, switches_cell(s["observed_model_changes"], s["switches"], s["receipts_missing"],
                                s["switch_reconstruction_coverage"]),
            f"{s['trace_coverage']}/{s['expected']} / {s['receipt_coverage']}/{s['expected']}",
        ]) + " |")
    return "\n".join(lines)


def completeness_matrix(data):
    """Reproducible arm-level values, method and evidence for the completed-call population."""
    arms = [data["arms"][arm]["summary"] for arm in CONFIGS]
    lines = ["| Metric | A | B | Best | Method and source |", "|---|---|---|---|---|"]

    def row(label, values, method):
        lines.append("| " + " | ".join([label, *(str(value) for value in values), method]) + " |")

    row("Pass count / rate", [f"{s['passed']}/{s['graded']} ({s['pass_rate']:.0%})" for s in arms],
        "Sum reward = 1 and divide by graded tasks. [Reward files](runs/) and held-out manifest.")
    for key, name in (("input", "Uncached input"), ("cacheRead", "Cache read"), ("cacheWrite", "Cache write"), ("output", "Output")):
        row(f"{name} USD (tokens)", [tokens_cell(s["cost_usd"][key], s["tokens"][key]) for s in arms],
            "Sum each token field and its registry-priced cost in the [usage events](traces/).")
    row("Total registry USD", [money(s["cost_usd"]["total"]) for s in arms],
        "Sum cost components and reconcile to [Harbor totals](runs/).")
    row("Cost per pass", [per_pass_cell(s["cost_usd"], s["passed"], False) for s in arms],
        "Divide total and each component by passes. Every denominator is zero.")
    row("Cache hit", [
        f"{cache_hit_cell(s['cache_hit'], s['cache_denominator'], False)}"
        + (f" ({s['tokens']['cacheRead']:,}/{s['cache_denominator']:,})" if s["cache_denominator"] else "")
        for s in arms], "Cache reads divided by all prompt tokens from [usage events](traces/).")
    row("All calls median / p95 ms", [latency_cell(s["provider_latency_ms"]) for s in arms],
        "Median and nearest-rank p95 over traced terminal assistant events, including errors.")
    row("Successful calls median / p95 ms", [latency_cell(s["provider_latency_ms_successful"], successful=True) for s in arms],
        "Same calculation after excluding error and aborted events.")
    row("Recorded pacing ms", [s["pacing_wait_ms"] for s in arms], "Sum traced rate_limit_wait durations.")
    row("Wall-clock s (sum / mean / median)", [
        " / ".join(f"{s['wall_seconds_per_task'][k]:.6f}" for k in ("sum", "mean", "median")) for s in arms],
        "Subtract trial start from finish for all 15 [Harbor trial results](runs/).")
    row("Router switches", [switches_cell(s["observed_model_changes"], s["switches"], s["receipts_missing"],
                                          s["switch_reconstruction_coverage"]) for s in arms],
        "Sum shutdown receipts and the [B pyinfra reconstruction](#b-pyinfra-switch-reconstruction).")
    row("Task traces", [f"{s['trace_coverage']}/{s['expected']}" for s in arms], "[Frozen traces](traces/).")
    row("Original shutdown receipts", [f"{s['receipt_coverage']}/{s['expected']}" for s in arms],
        "Count original receipt events. Reconstruction adds no receipt.")
    row("Reconciled tasks / recorded calls", [
        f"{s['usage_reconciliation_coverage']}/{s['expected']} tasks; {s['reconciled_completed_calls']} calls"
        for s in arms], "[Journal, runtime and trajectory extracts](evidence/results-integrity/frozen-call-reconciliation.jsonl) joined to traces.")
    row("Provider billing", ["Unverified"] * 3,
        "No invoices or independent record of unobserved provider activity.")
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jobs", type=Path, help="read a separate A/B/Best Harbor jobs directory")
    parser.add_argument("--extract-frozen", type=Path, help="print sanitized reconciliation from original local Harbor jobs")
    parser.add_argument("--allow-partial", action="store_true")
    parser.add_argument("--summary", action="store_true")
    parser.add_argument("--verify", action="store_true", help="fail on trace reconciliation issues")
    parser.add_argument("--markdown", action="store_true", help="print the primary RESULTS.md table")
    parser.add_argument("--completeness", action="store_true", help="print the frozen arm-level completeness matrix")
    parser.add_argument("--check-results", type=Path, help="fail unless this file contains the generated table verbatim")
    args = parser.parse_args()
    if args.extract_frozen:
        for row in extract_reconciliation(args.extract_frozen):
            print(json.dumps(row, separators=(",", ":")))
        return
    data = report(args.jobs or ROOT / "runs", None if args.jobs else ROOT / "traces", args.allow_partial)
    if args.verify:
        issues = [f"{row['config']}/{row['task']}: {issue}"
                  for arm in data["arms"].values() for row in arm["tasks"] for issue in row["issues"]]
        if issues:
            raise SystemExit("\n".join(issues))
    if args.markdown:
        print(markdown_table(data))
        return
    if args.completeness:
        print(completeness_matrix(data))
        return
    if args.check_results:
        text = args.check_results.read_text()
        if markdown_table(data) not in text:
            raise SystemExit(f"{args.check_results} does not contain the generated primary table")
        if completeness_matrix(data) not in text:
            raise SystemExit(f"{args.check_results} does not contain the generated completeness matrix")
        if "N/A" in text:
            raise SystemExit(f"{args.check_results} contains a generic N/A entry")
        residue = [marker for marker in ("/bin/zsh", "/bin/bash", "/bin/sh") if marker in text]
        if residue:
            raise SystemExit(f"{args.check_results} contains shell-expansion residue: {residue}")
        print(f"{args.check_results}: primary table matches the audit")
        return
    if args.summary:
        for config, arm in data["arms"].items():
            print(json.dumps({"config": config, **arm["summary"], "missing_tasks": arm["missing_tasks"]}))
    else:
        print(json.dumps(data, indent=2))


if __name__ == "__main__":
    main()
