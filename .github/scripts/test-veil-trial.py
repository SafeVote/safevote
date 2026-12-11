import contextlib
import importlib.util
import io
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("trial", Path(__file__).with_name("veil-trial.py"))
trial = importlib.util.module_from_spec(spec)
spec.loader.exec_module(trial)


class ModelTrial(unittest.TestCase):
    def test_restore_refuses_before_extraction(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "archive"
            path.write_bytes(b"changed")
            work = Path(tmp) / "restore"
            with self.assertRaisesRegex(ValueError, "archive digest"):
                trial.restore(work, path, "0" * 64)
            self.assertFalse(work.exists())

    def test_group_log(self):
        line = "ok    every state of small step: 2 invariants (7 states, 3 s)"
        end = "Every check gave the expected outcome"
        self.assertEqual(trial.coverage(line + "\n" + end), [["every state of small step: 2 invariants", 7]])
        for bad in (line, end, line.replace("ok", "FAIL") + "\n" + end):
            with self.assertRaises(ValueError):
                trial.coverage(bad)

    def test_matched_jobs(self):
        rows = [{"arm": arm, "group": n, "coverage": [["every state of X", 2]],
                 "commit": "sha", "image": "image", "comparedArchive": "archive", "seconds": 1}
                for arm in ("fresh", "restored") for n in range(1, 4)]
        names = ["Build the checker", *(f"{r['arm']} group {r['group']}" for r in rows)]
        jobs = [{"name": name, "conclusion": "success",
                 "started_at": "2026-12-11T12:30:00Z", "completed_at": "2026-12-11T12:31:30Z"}
                for name in names]
        def report(records):
            with contextlib.redirect_stdout(io.StringIO()) as output:
                trial.report(records, jobs, "sha", "image", "archive")
            return output.getvalue()
        self.assertIn("another 1.50 runner minutes", report(rows))
        for changes, why in (({"image": "wrong"}, "Mismatched"), ({"commit": "other"}, "Mismatched"),
                             ({"comparedArchive": "wrong"}, "Mismatched"), ({"coverage": [["every state of X", 3]]}, "different")):
            with self.assertRaisesRegex(ValueError, why):
                report([*rows[:-1], {**rows[-1], **changes}])
        with self.assertRaisesRegex(ValueError, "six group measurements"):
            report(rows[:-1])
        with self.assertRaisesRegex(ValueError, "duplicate"):
            report(rows + rows)


if __name__ == "__main__":
    unittest.main()
