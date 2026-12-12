"""Synthetic tests and read-only frozen evidence regression for the reporter."""
import copy
import json
from pathlib import Path
import runpy
import tempfile
import os
import subprocess
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from benchmarks.model_pools import resolve_pool, router_environment

audit = runpy.run_path(str(Path(__file__).with_name("audit-results.py")))


class AuditTests(unittest.TestCase):
    def test_frozen_totals_and_timeout_coverage(self):
        root = audit["ROOT"]
        report = audit["report"](root / "runs", root / "traces")
        arms = report["arms"]
        self.assertEqual([arms[arm]["summary"]["passed"] for arm in ("A", "B", "Best")], [0, 0, 0])
        self.assertTrue(all(arm["summary"]["cost_per_pass"] is None for arm in arms.values()))
        self.assertAlmostEqual(arms["A"]["summary"]["cost_usd"]["total"], 0.1861851)
        self.assertEqual(arms["B"]["summary"]["receipt_coverage"], 4)
        self.assertEqual(arms["B"]["summary"]["switches"], 0)
        self.assertEqual(arms["B"]["summary"]["agent_timeouts"], 1)
        self.assertEqual(sum(len(row["decisions"]) for row in arms["Best"]["tasks"]), 5)
        self.assertTrue(all(not row["issues"] for arm in arms.values() for row in arm["tasks"]))

    def test_every_required_brief_metric_is_computed_from_frozen_evidence(self):
        root = audit["ROOT"]
        arms = audit["report"](root / "runs", root / "traces")["arms"]
        expected = {
            # arm: (all-call median n, successful median n, successful median, wall mean, wall median, model changes, receipts missing)
            "A": (3039, 27, 3527, 22, 98.3986, 33.6446, 0, 0),
            "B": (842, 19, 911, 15, 807.586, 279.564, 0, 1),
            "Best": (1452, 5, None, 0, 26.9512, 20.5645, 0, 0),
        }
        for arm, (median, n, ok, ok_n, mean, wall_median, changes, missing) in expected.items():
            summary = arms[arm]["summary"]
            self.assertEqual((summary["provider_latency_ms"]["median"], summary["provider_latency_ms"]["samples"]), (median, n))
            self.assertEqual((summary["provider_latency_ms_successful"]["median"], summary["provider_latency_ms_successful"]["samples"]), (ok, ok_n))
            self.assertAlmostEqual(summary["wall_seconds_per_task"]["mean"], mean, places=3)
            self.assertAlmostEqual(summary["wall_seconds_per_task"]["median"], wall_median, places=3)
            self.assertEqual(summary["wall_seconds_per_task"]["tasks"], 5)
            self.assertEqual(summary["observed_model_changes"], changes)
            self.assertEqual(summary["receipts_missing"], missing)
            per_pass = summary["cost_per_pass_components_usd"]
            self.assertEqual(per_pass["undefined_reason"], "0 passed tasks")
            self.assertTrue(all(per_pass[key] is None for key in ("cached_input", "uncached_input", "cache_write", "output", "total")))
            self.assertIn("paid prices unverified", summary["pricing_basis"])
        self.assertEqual(arms["B"]["summary"]["switches"], 0)
        self.assertEqual(len([row for arm in arms.values() for row in arm["tasks"]]), 15)

    def test_frozen_markdown_distinguishes_reconstruction_and_undefined_metrics(self):
        root = audit["ROOT"]
        report = audit["report"](root / "runs", root / "traces")
        table = audit["markdown_table"](report)
        task = next(line for line in table.splitlines() if line.startswith("| B | `pyinfra-"))
        arm = next(line for line in table.splitlines() if line.startswith("| **B**"))
        for cell in ("0.00009216 (1,024)", "0.00014059 (827)", "0 (0)",
                     "0.00009036 (251)", "0.00032311", "55.3214479%", "1084 / 1084 (n=1)",
                     "3017.064034", "0 (1 reconstructed)", "1/1 / 0/1"):
            self.assertIn(f" | {cell} |", task)
        for cell in ("0.00806446 (47,438)", "**0.00866458**", "6.5555687%", "842 / 1559 (n=19)",
                     "911 / 1559 (n=15)", "mean 807.586333 / median 279.563840 (sum 4037.931666, n=5)",
                     "5/5 / 4/5"):
            self.assertIn(f" | {cell} |", arm)
        self.assertNotIn("N/A", table)
        self.assertEqual(table.count("Undefined — 0 passes"), 18)
        self.assertEqual(table.count("Undefined — 0 recorded input tokens (0/0)"), 11)
        self.assertEqual(table.count("No successful calls (n=0)"), 11)
        best = report["arms"]["Best"]["summary"]
        self.assertIsNone(best["cost_per_pass"])
        self.assertEqual(best["cost_per_pass_inputs"]["passed_tasks"], 0)
        self.assertIsNone(best["cache_hit"])
        self.assertEqual(best["cache_hit_undefined_reason"], "0 recorded input tokens")
        self.assertIsNone(best["provider_latency_ms_successful"]["median"])
        self.assertIsNone(best["provider_latency_ms_successful"]["p95_nearest_rank"])
        self.assertEqual(best["provider_latency_ms_successful"]["undefined_reason"], "empty latency sample")

    def test_completed_usage_reconciliation_is_separate_from_receipts_and_billing(self):
        root = audit["ROOT"]
        arms = audit["report"](root / "runs", root / "traces")["arms"]
        for config, call_count, receipts in (("A", 27, 5), ("B", 19, 4), ("Best", 5, 5)):
            summary = arms[config]["summary"]
            self.assertEqual(summary["reconciled_completed_calls"], call_count)
            self.assertEqual(summary["usage_reconciliation_coverage"], 5)
            self.assertEqual(summary["receipt_coverage"], receipts)
            self.assertEqual(summary["trace_coverage"], 5)
            self.assertFalse(summary["provider_billing_verified"])
        row = arms["B"]["tasks"][1]
        self.assertEqual(row["reconciled_completed_calls"], 1)
        self.assertFalse(row["receipt_complete"])
        self.assertIsNone(row["receipt"])
        self.assertEqual(row["switches"], 0)
        self.assertTrue(row["switch_count_source"].startswith("reconstructed"))
        for source, tokens, cost in (
            (row, (827, 1024, 0, 251), (0.00014059, 0.00009216, 0, 0.00009036)),
            (arms["B"]["summary"], (47438, 3328, 0, 835), (0.00806446, 0.00029952, 0, 0.00030060)),
        ):
            for key, count, dollars, rate in zip(audit["BUCKETS"], tokens, cost, (0.17, 0.09, 0, 0.36)):
                self.assertEqual(source["tokens"][key], count)
                self.assertAlmostEqual(source["cost_usd"][key], dollars, places=12)
                self.assertAlmostEqual(dollars, count * rate / 1_000_000, places=12)
            self.assertAlmostEqual(source["cost_usd"]["total"], sum(cost), places=12)
        self.assertEqual(row["pacing_wait_ms"], 0)
        self.assertEqual(arms["B"]["summary"]["pacing_wait_ms"], 896823)

    def test_missing_and_contradictory_reconciliation_evidence_fails_closed(self):
        root = audit["ROOT"]
        extracts = audit["read_trace"](audit["RECONCILIATION"])
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "extract.jsonl"
            with self.assertRaisesRegex(ValueError, "Missing frozen reconciliation"):
                audit["report"](root / "runs", root / "traces", reconciliation_path=path)
            path.write_text("\n".join(map(json.dumps, extracts[:-1])))
            with self.assertRaisesRegex(ValueError, "one reconciliation extract"):
                audit["report"](root / "runs", root / "traces", reconciliation_path=path)

        trial = next(row for row in extracts if row["config"] == "B" and row["task"] == audit["TASKS"][1])
        base = root / "runs" / "B" / trial["task"]
        trace = root / "traces" / "B" / (trial["task"] + ".jsonl")
        without_evidence = audit["trial"]("B", trial["task"], base, trace)
        self.assertIsNone(without_evidence["switches"])
        self.assertEqual(without_evidence["cost_coverage"], "partial")

        for source in ("journal", "runtime"):
            with self.subTest(source=source):
                contradictory = copy.deepcopy(trial)
                assistant = next(record for record in contradictory[source] if "usage" in record)
                assistant["usage"]["cacheRead"] += 1
                with self.assertRaisesRegex(ValueError, "assistant observations differ"):
                    audit["trial"]("B", trial["task"], base, trace, contradictory)
        contradictory = copy.deepcopy(trial)
        contradictory["trajectory"][0]["metrics"]["extra"]["cache_write_tokens"] = 1
        with self.assertRaisesRegex(ValueError, "cache writes differ"):
            audit["trial"]("B", trial["task"], base, trace, contradictory)
        contradictory = copy.deepcopy(trial)
        contradictory["runtime"][-1]["type"] = "turn_end"
        with self.assertRaisesRegex(ValueError, "cannot reconstruct"):
            audit["trial"]("B", trial["task"], base, trace, contradictory)

    def test_results_check_rejects_invented_zero_for_undefined_ratio(self):
        root = audit["ROOT"]
        with tempfile.TemporaryDirectory() as directory:
            replaced = Path(directory) / "RESULTS.md"
            original = (root / "RESULTS.md").read_text()
            replaced.write_text(original.replace("Undefined — 0 recorded input tokens (0/0)", "0%", 1))
            result = subprocess.run([sys.executable, "-B", str(root / "scripts/audit-results.py"),
                                     "--check-results", str(replaced)], capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("does not contain the generated primary table", result.stderr)

    def test_cost_per_pass_splits_components_only_when_tasks_pass(self):
        costs = {"input": 0.3, "cacheRead": 0.1, "cacheWrite": 0.0, "output": 0.6, "total": 1.0}
        self.assertEqual(audit["cost_per_pass"](costs, 2), {"undefined_reason": None, "cached_input": 0.05,
                         "uncached_input": 0.15, "cache_write": 0.0, "output": 0.3, "total": 0.5})
        self.assertIsNone(audit["cost_per_pass"](costs, 0)["output"])

    def test_results_markdown_contains_the_generated_table_and_no_shell_residue(self):
        root = audit["ROOT"]
        completed = subprocess.run([sys.executable, "-B", str(root / "scripts/audit-results.py"), "--check-results",
                                    str(root / "RESULTS.md")], capture_output=True, text=True)
        self.assertEqual(completed.returncode, 0, completed.stdout + completed.stderr)
        with tempfile.TemporaryDirectory() as directory:
            corrupted = Path(directory) / "RESULTS.md"
            corrupted.write_text((root / "RESULTS.md").read_text() + "\nCache writes were 0 tokens and /bin/zsh\n")
            completed = subprocess.run([sys.executable, "-B", str(root / "scripts/audit-results.py"), "--check-results",
                                        str(corrupted)], capture_output=True, text=True)
            self.assertNotEqual(completed.returncode, 0)
            self.assertIn("shell-expansion residue", completed.stdout + completed.stderr)

    def test_switch_evidence_reproduces_documented_break_evens(self):
        root = audit["ROOT"]
        data = json.loads(subprocess.run([sys.executable, "-B", str(root / "scripts/switch-evidence.py")],
                                         capture_output=True, text=True, check=True).stdout)
        call4, call5 = data["historical_tuning"]
        self.assertAlmostEqual(call4["stay_usd"], 0.011652, places=12)
        self.assertAlmostEqual(call4["switch_usd"], 0.00066056, places=12)
        self.assertAlmostEqual(call4["signed_usd"], -0.00044544, places=12)
        self.assertAlmostEqual(call4["volume_split_usd"]["input"], -0.00009588, places=12)
        self.assertAlmostEqual(call4["volume_split_usd"]["output"], -0.00034956, places=12)
        self.assertAlmostEqual(call5["signed_usd"], -0.00043082, places=12)
        self.assertAlmostEqual(call5["volume_usd"], -0.0003489, places=12)
        self.assertAlmostEqual(call5["cache_usd"], -0.00008192, places=12)
        even = data["break_even_frozen_registry_rates"]
        self.assertIn("P < 66.5n + 432o", even["closed_form"])
        plain = even["example_60000_prefix_no_new_tokens"]
        self.assertAlmostEqual(plain["continuous_output_threshold"], 1200 / 8.64, places=9)
        self.assertEqual(plain["minimum_whole_output_tokens"], 139)
        premium = even["hypothetical_1_25x_economy_write_premium"]
        self.assertAlmostEqual(premium["continuous_output_threshold"], 3750 / 8.64, places=9)
        self.assertEqual(premium["minimum_whole_output_tokens"], 435)
        self.assertAlmostEqual(data["frozen_pinned_A_copier"]["uncached_same_transcript_counterfactual_usd"], 0.412383, places=9)

    def test_partial_records_preserve_nulls(self):
        with tempfile.TemporaryDirectory() as directory:
            jobs = Path(directory)
            base = jobs / "A/test"
            base.mkdir(parents=True)
            task = audit["TASKS"][0]
            (base / "result.json").write_text(json.dumps({"task_name": f"swe-rebench/{task}"}))
            result = audit["report"](jobs, allow_partial=True)["arms"]["A"]
            self.assertEqual(len(result["missing_tasks"]), 4)
            self.assertIsNone(result["summary"]["pass_rate"])
            self.assertIsNone(result["summary"]["cost_usd"]["total"])
            self.assertIsNone(result["tasks"][0]["tokens"]["input"])
            self.assertEqual(result["summary"]["receipt_coverage"], 0)
            with self.assertRaises(ValueError):
                audit["report"](jobs)
            duplicate = jobs / "A/duplicate"
            duplicate.mkdir()
            (duplicate / "result.json").write_text((base / "result.json").read_text())
            with self.assertRaisesRegex(ValueError, "duplicate"):
                audit["report"](jobs, allow_partial=True)

    def test_pacing_distinguishes_no_waits_from_missing_trace(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            trace = base / "trace.jsonl"
            task = audit["TASKS"][0]
            missing = audit["trial"]("Best", task, base, trace)
            self.assertIsNone(missing["pacing_wait_observations"])
            self.assertIsNone(missing["pacing_wait_ms"])
            trace.write_text(json.dumps({"type": "session_start"}) + "\n")
            present = audit["trial"]("Best", task, base, trace)
            self.assertEqual(present["pacing_wait_observations"], 0)
            self.assertEqual(present["pacing_wait_ms"], 0)
            self.assertEqual(audit["aggregate"]([present, missing])["pacing_wait_ms"], 0)

    def test_trace_join_flags_missing_and_mismatched_outcomes(self):
        decision = {"type": "decision", "callId": 1, "sessionId": "s", "decision": {
            "selectedModel": {"provider": "g", "id": "a"}, "action": "stay",
        }}
        links, issues = audit["join_decisions"]([decision], None)
        self.assertEqual(links[0]["terminal_assistant_events"], 0)
        self.assertIsNone(links[0]["network_dispatch_confirmed"])
        self.assertIn("no recorded outcome", issues[0])
        _, issues = audit["join_decisions"]([decision, {
            "type": "usage", "callId": 1, "sessionId": "s", "model": "other/model",
        }], 0)
        self.assertIn("model differ", issues[0])
        with self.assertRaisesRegex(ValueError, "Duplicate decision"):
            audit["join_decisions"]([decision, decision], None)


class PredictionTests(unittest.TestCase):
    def test_official_results_exclude_recovery_evidence(self):
        root = Path(__file__).resolve().parents[1]
        data = audit["report"](root / "runs", root / "traces")
        self.assertEqual(data["provenance"], {"kind": "frozen", "evaluated_commit": audit["FROZEN_COMMIT"]})
        models = {model for arm in data["arms"].values() for row in arm["tasks"] for model in row["model_usage_events"]}
        self.assertEqual(models, {"google/gemini-3.5-flash", "groq/openai/gpt-oss-20b"})
        for arm in data["arms"].values():
            for row in arm["tasks"]:
                for receipt in row["receipts"]:
                    self.assertIn(receipt.get("modelPool", "original"), ("original",))
        table_rows = [line for line in (root / "RESULTS.md").read_text().splitlines() if line.startswith("|")]
        self.assertFalse([line for line in table_rows if "openrouter" in line.lower() or "nvidia" in line.lower()])

    def test_historical_score_reports_both_interpretations(self):
        root = Path(__file__).resolve().parents[1]
        scoring = runpy.run_path(str(root / "scripts/score-predictions.py"))
        adjudication = json.loads((root / "prediction-adjudication.json").read_text())
        self.assertEqual([row["probability"] for row in adjudication["predictions"]], [.08, .35, .55])
        operational = scoring["score"](scoring["rows"](adjudication, "operational_definition"))
        self.assertEqual((operational["resolved"], operational["total"]), (3, 3))
        self.assertAlmostEqual(operational["definitive_full_set_brier"], .11046666666666667)
        operational_p3_zero = scoring["score"]([
            {**row, "outcome": 0} for row in scoring["rows"](adjudication, "operational_definition")
        ])
        self.assertAlmostEqual(operational_p3_zero["definitive_full_set_brier"], .1438)
        coverage = scoring["score"](scoring["rows"](adjudication, "evidence_coverage"))
        self.assertEqual((coverage["resolved"], coverage["total"]), (1, 3))
        self.assertIsNone(coverage["definitive_full_set_brier"])
        self.assertAlmostEqual(coverage["resolved_subset_brier"], .2025)
        self.assertAlmostEqual(coverage["full_set_bounds"][0], .11046666666666667)
        self.assertAlmostEqual(coverage["full_set_bounds"][1], .49046666666666667)
        sensitivity = scoring["score"](scoring["rows"](adjudication, "evidence_coverage", p3_unresolved=True))
        self.assertEqual(sensitivity["resolved"], 0)
        self.assertIsNone(sensitivity["resolved_subset_brier"])
        self.assertAlmostEqual(sensitivity["full_set_bounds"][1], .5238)



class RecoveryTests(unittest.TestCase):
    def test_adapter_writes_pi_model_configuration_for_recovery_routing_only(self):
        import types
        stub = types.ModuleType("harbor.agents.installed.pi")
        stub.Pi = object
        saved = {name: sys.modules.get(name) for name in
                 ("harbor", "harbor.agents", "harbor.agents.installed", "harbor.agents.installed.pi")}
        for name in saved:
            sys.modules[name] = stub if name.endswith(".pi") else types.ModuleType(name)
        try:
            adapter = runpy.run_path(str(Path(__file__).resolve().parents[1] / "benchmarks/harbor_adapter.py"))
        finally:
            for name, module in saved.items():
                if module is None:
                    sys.modules.pop(name, None)
                else:
                    sys.modules[name] = module
        from benchmarks.model_pools import recovery_models_json
        routing = {"allow_fallbacks": False, "max_price": {"prompt": 0, "completion": 0, "image": 0, "audio": 0, "request": 0}}
        self.assertEqual(recovery_models_json(resolve_pool("recovery")[1]), {"providers": {"openrouter": {"modelOverrides": {
            "nvidia/nemotron-3-ultra-550b-a55b:free": {"compat": {"openRouterRouting": routing}}}}}})
        self.assertEqual(recovery_models_json(resolve_pool("original")[1]), {"providers": {}})
        previous = os.environ.get("ROUTER_MODEL_POOL")
        try:
            os.environ["ROUTER_MODEL_POOL"] = "original"
            self.assertIsNone(adapter["pi_model_configuration_command"]())
            os.environ["ROUTER_MODEL_POOL"] = "recovery"
            command = adapter["pi_model_configuration_command"]()
            with tempfile.TemporaryDirectory() as home:
                subprocess.run(["bash", "-c", command], check=True, env={"HOME": home, "PATH": os.environ["PATH"]})
                written = json.loads((Path(home) / ".pi/agent/models.json").read_text())
            self.assertEqual(written, recovery_models_json(resolve_pool("recovery")[1]))
        finally:
            if previous is None:
                os.environ.pop("ROUTER_MODEL_POOL", None)
            else:
                os.environ["ROUTER_MODEL_POOL"] = previous

    def test_recovery_environment_forwards_selected_configuration_without_other_credentials(self):
        self.assertEqual(resolve_pool("recovery")[1]["economy"]["credential"], "NVIDIA_API_KEY")
        with self.assertRaisesRegex(ValueError, "Unknown ROUTER_MODEL_POOL"):
            resolve_pool("unsupported")
        env = router_environment({"GEMINI_API_KEY": "unrelated-placeholder"}, {
            "ROUTER_MODEL_POOL": "recovery", "OPENROUTER_API_KEY": "local-openrouter",
            "NVIDIA_API_KEY": "local-nvidia", "ROUTER_OPENROUTER_CACHE_TTL_MS": "9000",
            "ROUTER_NVIDIA_CACHE_TTL_MS": "8000", "ROUTER_MODE": "pinned",
            "ROUTER_PIN_EFFORT": "medium", "ROUTER_PIN_MODEL": "nvidia/nvidia/nemotron-3.5-lightning-30b-a3b",
            "ROUTER_GEMINI_CACHE_TTL_MS": "1000", "GROQ_API_KEY": "unrelated-placeholder",
        })
        self.assertEqual(env["OPENROUTER_API_KEY"], "local-openrouter")
        self.assertEqual(env["NVIDIA_API_KEY"], "local-nvidia")
        self.assertEqual(env["ROUTER_OPENROUTER_CACHE_TTL_MS"], "9000")
        self.assertEqual(env["ROUTER_NVIDIA_CACHE_TTL_MS"], "8000")
        self.assertEqual(env["ROUTER_PIN_EFFORT"], "medium")
        self.assertEqual(env["ROUTER_BENCHMARK"], "1")
        self.assertNotIn("GROQ_API_KEY", env)
        self.assertNotIn("GEMINI_API_KEY", env)
        self.assertNotIn("ROUTER_GEMINI_CACHE_TTL_MS", env)

    def test_recovery_diagnostic_requires_heldout_and_diagnostic_authorization(self):
        root = audit["ROOT"]
        for command, grants, expected in (
            ("all", {"ROUTER_ALLOW_OFFICIAL": "1"}, "Invalid pool/command"),
            ("diagnostic", {"ROUTER_ALLOW_RECOVERY_DIAGNOSTIC": "1"}, "Held-out task access is not authorized"),
            ("diagnostic", {"ROUTER_ALLOW_OFFICIAL": "1"}, "Recovery diagnostic is not authorized"),
            ("smoke", {}, "Live smoke is not authorized"),
        ):
            with self.subTest(command=command, grants=grants):
                env = {key: value for key, value in os.environ.items() if not key.startswith("ROUTER_")}
                env.update(ROUTER_MODEL_POOL="recovery", **grants)
                result = subprocess.run(["bash", "scripts/run-benchmarks.sh", command],
                                        cwd=root, env=env, capture_output=True, text=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(expected, result.stdout)

    def test_recovery_reports_keep_diagnostic_provenance_and_zero_registry_pricing(self):
        with tempfile.TemporaryDirectory() as directory:
            jobs = Path(directory)
            manifest = jobs / "provenance.json"
            manifest.write_text(json.dumps({"model_pool": "recovery", "evaluation_kind": "official"}))
            with self.assertRaisesRegex(ValueError, "require diagnostic provenance"):
                audit["report"](jobs, allow_partial=True)
            manifest.write_text(json.dumps({"model_pool": "recovery", "evaluation_kind": "recovery_diagnostic"}))
            row = jobs / "Best/recovery-trial"
            trace = row / "artifacts/tmp/router-trace.jsonl"
            trace.parent.mkdir(parents=True)
            (row / "result.json").write_text(json.dumps({"task_name": f"swe-rebench/{audit['TASKS'][0]}"}))
            model = "openrouter/nvidia/nemotron-3-ultra-550b-a55b:free"
            events = [
                {"type": "session_start", "sessionId": "r", "modelPool": "recovery"},
                {"type": "decision", "callId": 1, "sessionId": "r", "pricing": {model: {"inputPerMillion": 0}},
                 "decision": {"action": "stay", "selectedModel": {"provider": "openrouter", "id": model.split("/", 1)[1]}}},
                {"type": "provider_request", "callId": 1, "sessionId": "r", "model": model},
                {"type": "receipt", "sessionId": "r", "modelPool": "recovery", "switches": 0},
            ]
            trace.write_text("\n".join(map(json.dumps, events)))
            report = audit["report"](jobs, allow_partial=True)
            self.assertEqual(report["provenance"]["kind"], "recovery diagnostic (not official evaluation)")
            self.assertEqual(report["registry_rate_snapshots"], {model: {"inputPerMillion": 0}})
            self.assertEqual(report["arms"]["Best"]["tasks"][0]["issues"], [])
            self.assertIsNone(report["arms"]["Best"]["summary"]["cost_usd"]["total"])

if __name__ == "__main__":
    unittest.main()
