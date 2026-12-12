"""Synthetic tests and read-only frozen evidence regression for the reporter."""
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
        self.assertIsNone(arms["B"]["summary"]["switches"])
        self.assertEqual(arms["B"]["summary"]["agent_timeouts"], 1)
        self.assertEqual(sum(len(row["decisions"]) for row in arms["Best"]["tasks"]), 5)
        self.assertTrue(all(not row["issues"] for arm in arms.values() for row in arm["tasks"]))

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
    def test_historical_score_excludes_unresolved_outcomes(self):
        root = Path(__file__).resolve().parents[1]
        scoring = runpy.run_path(str(root / "scripts/score-predictions.py"))
        records = json.loads((root / "prediction-adjudication.json").read_text())["predictions"]
        result = scoring["score"](records)
        self.assertEqual((result["resolved"], result["total"]), (1, 3))
        self.assertIsNone(result["definitive_full_set_brier"])
        self.assertAlmostEqual(result["resolved_subset_brier"], .2025)
        self.assertAlmostEqual(result["full_set_bounds"][0], .11046666666666667)
        self.assertAlmostEqual(result["full_set_bounds"][1], .49046666666666667)
        sensitivity = scoring["score"]([
            {**row, "outcome": None} if row["id"] == 3 else row for row in records
        ])
        self.assertEqual(sensitivity["resolved"], 0)
        self.assertIsNone(sensitivity["resolved_subset_brier"])
        self.assertAlmostEqual(sensitivity["full_set_bounds"][0], .11046666666666667)
        self.assertAlmostEqual(sensitivity["full_set_bounds"][1], .5238)



class RecoveryTests(unittest.TestCase):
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
