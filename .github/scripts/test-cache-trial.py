"""Offline restore-path and Actions job-report checks."""
import copy
import os
import runpy
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
report = runpy.run_path(str(SCRIPTS / "report-cache-trial.py"))["report"]
sha = "a" * 64
prefix = "core-trial-123-2-"


class Trial(unittest.TestCase):
    def test_restore(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            elan = root / ".elan"
            tc = elan / "toolchains"
            lake = Path(".lake/build")
            (root / "lean-toolchain").write_text("leanprover/lean4:v4.36.0\n")

            def check(arm, path, verdict, hit="", match=None):
                key = prefix + ("pinned-lean-v1-abc" if path == tc else "lake-build-v1-xyz")
                env = dict(os.environ, ELAN_HOME=str(elan), ARM=arm, EXACT=hit, PRIMARY=key,
                           MATCHED=key if match is None and hit == "true" else match or "",
                           GITHUB_RUN_ID="123", GITHUB_RUN_ATTEMPT="2")
                result = subprocess.run(["bash", SCRIPTS / "check-cache-arm.sh", path],
                                        cwd=root, env=env, capture_output=True)
                self.assertEqual(result.returncode == 0, verdict, (arm, path, hit, match))

            for path in (tc, lake):
                check("cold", path, True)
                check("cold", path, False, "false", "old")
                check("warm", path, False)
                check("warm", path, False, "true")
            pinned = tc / "leanprover--lean4---v4.36.0"
            (pinned / "bin").mkdir(parents=True)
            (pinned / ".pinned-archive-sha256").write_text("marker")
            (pinned / "bin/lean").touch(0o755)
            check("warm", tc, True, "true")
            check("warm", tc, False, "true", "wrong-key")
            (root / lake / "bin").mkdir(parents=True)
            for name in ("safevote-diagnostics", "safevote-sig"):
                (root / lake / "bin" / name).touch(0o755)
            check("warm", lake, False, "true")
            (root / lake / "bin/safevote").touch(0o755)
            check("warm", lake, True, "true")
            for path in (tc, lake):
                check("cold", path, False)

    def test_report(self):
        records, jobs = {}, []
        always = ["Restore the pinned Lean toolchain", "Install checked elan and validate or install Lean",
                  "Restore the matching Lake build", "Build the shared executables",
                  "Kernel replay and core tests", "Replay the signed election with the standalone TypeScript client"]
        cold_only = ["Save the checked toolchain", "Save the shared Lake build",
                     "Build and verify the standard CLI without npm or legacy code"]
        for arm in ("cold", "warm"):
            records[arm] = dict(arm=arm, sha=sha, image="20261211", cli="b"*64,
                                lake=prefix+"lake-build-v1-xyz", toolchain=prefix+"pinned-lean-v1-abc")
            times = dict(started_at="2026-12-11T00:00:00Z", completed_at="2026-12-11T00:02:00Z")
            steps = [dict(times, name=n, conclusion="success" if n in always or arm == "cold" else "skipped")
                     for n in always + cold_only]
            jobs.append(dict(times, name=arm+" / Lean / core", head_sha=sha, conclusion="success", steps=steps))
        self.assertIn("Whole core job | 2.00 | 2.00", report(records, jobs, sha, "123", "2"))
        for field, bad in (("cli", "c"*64), ("image", "other"), ("sha", "old"), ("lake", "lake-build-v1-xyz")):
            wrong = copy.deepcopy(records)
            wrong["warm"][field] = bad
            with self.assertRaises(ValueError):
                report(wrong, jobs, sha, "123", "2")
        jobs[1]["steps"][4]["conclusion"] = "skipped"
        with self.assertRaises(ValueError):
            report(records, jobs, sha, "123", "2")


if __name__ == "__main__":
    unittest.main()
