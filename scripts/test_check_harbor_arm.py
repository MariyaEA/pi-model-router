"""Offline fixture tests for the fail-closed arm checker used between benchmark arms."""
import json
from pathlib import Path
import runpy
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
checker = runpy.run_path(str(Path(__file__).with_name("check-harbor-arm.py")))
TASKS = json.loads((ROOT / "benchmarks/heldout.json").read_text())["tasks"]
RECEIPT = {"type": "receipt", "modelPool": "original", "reportedCostUsd": 0.01}


class ArmFixture:
    def __init__(self, tasks=TASKS, pool=None):
        self._temp = tempfile.TemporaryDirectory()
        self.arm = Path(self._temp.name) / "job" / "A"
        self.arm.mkdir(parents=True)
        if pool:
            (self.arm.parent / "provenance.json").write_text(json.dumps({"model_pool": pool}))
        self.trials = [self.add(task, index) for index, task in enumerate(tasks)]

    def add(self, task, index, events=None, result=None):
        trial = self.arm / f"{task}__trial{index}"
        (trial / "verifier").mkdir(parents=True)
        (trial / "artifacts/tmp").mkdir(parents=True)
        (trial / "result.json").write_text(json.dumps(result or {"task_name": task, "exception_info": None}))
        (trial / "verifier/reward.txt").write_text("0")
        self.write_events(trial, events or [{"type": "usage"}, RECEIPT])
        return trial

    @staticmethod
    def write_events(trial, events):
        (trial / "artifacts/tmp/router-trace.jsonl").write_text("".join(json.dumps(e) + "\n" for e in events))

    def check(self, expected=None):
        checker["main"](str(self.arm), len(self.trials) if expected is None else expected)

    def close(self):
        self._temp.cleanup()


class ArmCheckerTests(unittest.TestCase):
    def setUp(self):
        self.fixture = ArmFixture()

    def tearDown(self):
        self.fixture.close()

    def assertStops(self, message, expected=None, fixture=None):
        with self.assertRaisesRegex(ValueError, message):
            (fixture or self.fixture).check(expected)

    def test_accepts_complete_heldout_arm(self):
        self.fixture.check(5)

    def test_rejects_missing_or_extra_trials(self):
        self.assertStops("expected 6 trials", expected=6)
        self.fixture.trials.pop().joinpath("result.json").unlink()
        for path in sorted(self.fixture.arm.glob(f"{TASKS[-1]}__*/**/*"), reverse=True):
            path.unlink() if path.is_file() else path.rmdir()
        self.fixture.arm.joinpath(f"{TASKS[-1]}__trial4").rmdir()
        self.assertStops("expected 5 trials", expected=5)

    def test_rejects_duplicate_and_missing_task_identity(self):
        fixture = ArmFixture(tasks=[*TASKS[:4], TASKS[0]])
        self.addCleanup(fixture.close)
        self.assertStops("duplicate task identity", fixture=fixture)
        (self.fixture.trials[0] / "result.json").write_text(json.dumps({"exception_info": None}))
        self.assertStops("invalid or duplicate task identity")

    def test_rejects_unexpected_heldout_task(self):
        fixture = ArmFixture(tasks=[*TASKS[:4], "other__task-1"])
        self.addCleanup(fixture.close)
        self.assertStops("does not match the held-out manifest", fixture=fixture)

    def test_rejects_harbor_exception(self):
        (self.fixture.trials[2] / "result.json").write_text(json.dumps(
            {"task_name": TASKS[2], "exception_info": {"exception_type": "AgentTimeoutError"}}))
        self.assertStops("AgentTimeoutError")

    def test_rejects_missing_reward_trace_or_invalid_reward(self):
        (self.fixture.trials[1] / "verifier/reward.txt").unlink()
        self.assertStops("incomplete reward or trace")
        (self.fixture.trials[1] / "verifier/reward.txt").write_text("0")
        (self.fixture.trials[3] / "artifacts/tmp/router-trace.jsonl").unlink()
        self.assertStops("incomplete reward or trace")
        ArmFixture.write_events(self.fixture.trials[3], [RECEIPT])
        (self.fixture.trials[4] / "result.json").write_text(json.dumps({"task_name": TASKS[4], "reward_valid": False}))
        self.assertStops("incomplete reward or trace")

    def test_rejects_missing_receipt(self):
        ArmFixture.write_events(self.fixture.trials[0], [{"type": "usage"}])
        self.assertStops("missing receipt")

    def test_stops_on_every_failure_event(self):
        self.assertEqual(checker["STOP_EVENTS"], {
            "provider_failure", "turn_timeout", "invalid_usage", "historical_usage_invalid",
            "budget_or_policy_block", "tool_policy_block", "subtask_initialization_failed"})
        for event in sorted(checker["STOP_EVENTS"]):
            with self.subTest(event=event):
                ArmFixture.write_events(self.fixture.trials[0], [{"type": event}, RECEIPT])
                self.assertStops("provider/policy failure")

    def test_stops_recovery_receipt_with_nonzero_cost_or_wrong_pool(self):
        fixture = ArmFixture(pool="recovery")
        self.addCleanup(fixture.close)
        zero = {"type": "receipt", "modelPool": "recovery", "reportedCostUsd": 0}
        for trial in fixture.trials:
            ArmFixture.write_events(trial, [zero])
        fixture.check(5)
        ArmFixture.write_events(fixture.trials[0], [{**zero, "reportedCostUsd": 0.0001}])
        self.assertStops("zero cost not confirmed", fixture=fixture)
        ArmFixture.write_events(fixture.trials[0], [{**zero, "modelPool": "original"}])
        self.assertStops("zero cost not confirmed", fixture=fixture)

    def test_recovery_receipt_is_checked_without_launch_provenance(self):
        ArmFixture.write_events(self.fixture.trials[0], [
            {"type": "receipt", "modelPool": "recovery", "reportedCostUsd": 0.0001}])
        self.assertStops("zero cost not confirmed")

    def test_preserved_recovery_diagnostic_stops(self):
        arm = ROOT / "artifacts/recovery-v2/recovery_diagnostic/diagnostic-20261212-01/A"
        if not arm.is_dir():
            self.skipTest("local diagnostic artifacts are not present")
        with self.assertRaisesRegex(ValueError, "provider/policy failure"):
            checker["main"](str(arm), 5)


if __name__ == "__main__":
    unittest.main()
