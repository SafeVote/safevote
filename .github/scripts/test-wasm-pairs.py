"""Check quiet-window thresholds and benchmark report completeness without a browser."""
import copy
import json
from pathlib import Path
import runpy
import tempfile
import unittest

here = Path(__file__).parent
window = runpy.run_path(str(here / "wasm-pair-host.py"))["window"]
reports = runpy.run_path(str(here / "report-wasm-pairs.py"))["checked_runs"]


class Tests(unittest.TestCase):
    def test_window(self):
        def cpu(user=0, idle=100, steal=0):
            return [user, 0, 0, idle, 0, 0, 0, steal]
        before = {f"cpu{i}": cpu(idle=0) for i in range(8)}
        quiet = {n: cpu() for n in before}
        self.assertEqual(window(before, quiet)["status"], "quiet")
        for hot in (cpu(user=21, idle=79), cpu(idle=99, steal=1)):
            self.assertEqual(window(before, {**quiet, "cpu0": hot})["status"], "busy")
        self.assertEqual(window(before, dict.fromkeys(before, cpu(user=6, idle=94)))["status"], "busy")
        with self.assertRaises(ValueError):
            window(before, {})
        with self.assertRaises(ValueError):
            window(before, before)

    def test_report(self):
        rows = []
        for engine in ("chromium", "webkit"):
            for op in ("draft", "tally", "districts"):
                row = {"engine": engine, "fixture": op, "kind": "draft" if op == "draft" else "format2",
                       "browserVersion": "test", "haclSha256": "1"*64, "portableSha256": "2"*64,
                       "evidenceSha256": "3"*64, "nativeReportSha256": "4"*64, "nativeMatch": True,
                       "reviewSha256": "5"*64, "submissionSha256": "6"*64,
                       "medianMs": {"portable": 2, "hacl": 1}, "samples": []}
                for order in [["portable", "hacl"], ["hacl", "portable"]] * 2:
                    row["samples"].append({"order": order, "portableMs": 2, "haclMs": 1, "host": {"status": "quiet"}})
                rows.append(row)
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            def run(data):
                (directory / "benchmark.log").write_text("\n".join(json.dumps(r, separators=(",", ":")) for r in data))
                return reports(directory)
            self.assertTrue(all(r["comparison"] == "same median direction" for r in run(rows)))
            rows[0]["samples"][0]["host"]["status"] = "unsupported"
            rows[1]["samples"][1]["host"]["status"] = "busy"
            results = run(rows)
            self.assertEqual(results[0]["comparison"], "unsupported host observation")
            self.assertEqual(results[1]["quietPairs"], 3)
            self.assertEqual(results[1]["comparison"], "busy before one or more pairs")
            for change in ("missing", "order", "digest"):
                bad = copy.deepcopy(rows)
                if change == "missing":
                    bad.pop()
                elif change == "order":
                    bad[0]["samples"][0]["order"].reverse()
                else:
                    bad[-1]["evidenceSha256"] = "7"*64
                with self.assertRaises(ValueError):
                    run(bad)


if __name__ == "__main__":
    unittest.main()
