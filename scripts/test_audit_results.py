"""Synthetic tests and read-only frozen evidence regression for the reporter."""
import json
from pathlib import Path
import runpy
import tempfile
import unittest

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


if __name__ == "__main__":
    unittest.main()
