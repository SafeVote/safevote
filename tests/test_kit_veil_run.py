"""Exercise the optional Veil worker contract without running a toolchain."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import kit_veil_run


class VeilRunTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        self.work, self.kit = root / "private work", root / "kit"
        self.source = self.work / "source"
        self.specs = self.source / "specs"
        self.quint = self.specs / "node_modules/@informalsystems/quint/dist/src"
        self.tools = self.work / "toolchain"
        self.workspace = self.work / "veil"
        self.marker = self.workspace / ".quint-built"
        (self.kit / "veil").mkdir(parents=True)
        (self.workspace / ".lake/packages").mkdir(parents=True)
        (self.work / "tmp").mkdir()
        (self.work / "npm-cache").mkdir()
        for folder in (self.workspace, self.quint / "lean"):
            (folder / "Quint").mkdir(parents=True)
            for name in ("lakefile.lean", "lean-toolchain", "lake-manifest.json",
                         "Quint.lean", "Quint/T.lean"):
                (folder / name).write_bytes(b"fixture")
        for name in ("elan-init", "node/bin/node", "node/bin/npm", "veil-lean/bin/lean",
                     "veil-lean/bin/lake", "veil-lean/bin/leanc", "veil-lean/bin/clang"):
            self.executable(self.tools / name)
        self.curl = self.work / "veil-downloads/curl"
        self.executable(self.curl)
        self.env = {"CURL": str(self.curl), "npm_config_cache": str(self.work / "npm-cache"),
                    "PATH": "/outside", "HOME": "/outside", "QUINT_LEAN_DIR": "/outside",
                    "ELAN_TOOLCHAIN": "other", "LAKE": "/outside/lake", "NODE_OPTIONS": "outside"}

    def executable(self, path):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.touch()
        path.chmod(0o700)

    def start(self):
        kit_veil_run.run(self.source, self.kit, self.work, self.env)

    def test_isolated_install_then_check(self):
        self.exercise(full=False)

    def test_full_suite_uses_the_unfiltered_driver(self):
        self.exercise(full=True)

    def exercise(self, full):
        calls = []

        def launch(argv, *, cwd, env, check):
            self.assertTrue(check)
            self.assertEqual(env["HOME"], str(self.work / "veil-home"))
            self.assertFalse(set(env) & {"QUINT_LEAN_DIR", "ELAN_TOOLCHAIN", "LAKE", "NODE_OPTIONS"})
            self.assertEqual(env["npm_config_offline"], "true")
            self.assertEqual(env["npm_config_cache"], self.env["npm_config_cache"])
            self.assertEqual(env["GIT_ALLOW_PROTOCOL"], "")
            self.assertEqual(env["CURL"], str(self.curl))
            self.assertEqual(env["LAKE_NO_CACHE"], "true")
            elan = self.tools / "veil-elan/bin"
            if not calls:
                self.assertEqual(argv, [self.tools / "elan-init", "-y", "--no-modify-path",
                                        "--default-toolchain", "none"])
                self.executable(elan / "elan")
            else:
                commands = self.work / "veil-home/lean-bin"
                path = env["PATH"]
                self.assertEqual(path.split(os.pathsep)[:4], list(map(str, [
                    self.curl.parent, commands, self.tools / "node/bin", elan])))
                for name in ("lean", "lake", "leanc"):
                    selected = Path(shutil.which(name, path=path))
                    self.assertEqual(selected.resolve(strict=True), self.tools / "veil-lean/bin" / name)
                self.assertEqual(shutil.which("clang", path=path),
                                 shutil.which("clang", path="/usr/bin:/bin:/usr/sbin:/sbin"))
                self.assertEqual(argv[0], self.tools / "node/bin/node")
                if len(calls) == 1:
                    self.assertEqual(argv[1:], [self.quint / "cli.js", "veil", "install"])
                    self.assertEqual(cwd, self.specs)
                    link = Path(env["QUINT_HOME"]) / "veil/workspace-a81ece5d20f00af7"
                    self.assertEqual(link.resolve(strict=True), self.workspace)
                    self.assertFalse(self.marker.exists())
                    # Only the simulated child writes the fixture's build marker.
                    self.marker.write_bytes(b"b0f604950251c79d")
                else:
                    self.assertEqual(cwd, self.source)
                    tail = [] if full else ["clock-retention", "step"]
                    self.assertEqual(argv[1:], [self.specs / "check.ts", "verify", *tail])
            calls.append(argv)

        before = self.env.copy()
        with patch("subprocess.run", side_effect=launch):
            kit_veil_run.run(self.source, self.kit, self.work, self.env, full=full)
        self.assertEqual(len(calls), 3)
        self.assertEqual(self.env, before)

    def test_missing_leanc_does_not_fall_back_to_elan(self):
        (self.tools / "veil-lean/bin/leanc").unlink()
        with patch("subprocess.run", side_effect=AssertionError("unexpected launch")):
            with self.assertRaisesRegex(ValueError, "Missing Veil tool: .*leanc"):
                self.start()

    def test_missing_build_marker_stops_before_check(self):
        with patch("subprocess.run", side_effect=lambda *a, **kw:
                   self.executable(self.tools / "veil-elan/bin/elan")) as run:
            with self.assertRaisesRegex(ValueError, "did not finish"):
                self.start()
            self.assertEqual(run.call_count, 2)

    def test_no_reuse_or_fallback(self):
        with patch("subprocess.run", side_effect=AssertionError("unexpected launch")):
            self.marker.write_bytes(b"b0f604950251c79d")
            with self.assertRaisesRegex(ValueError, "fresh"):
                self.start()
            self.marker.unlink()
            (self.quint / "lean/Quint.lean").write_bytes(b"other")
            with self.assertRaisesRegex(ValueError, "library differs"):
                self.start()
            self.curl.unlink()
            with self.assertRaisesRegex(ValueError, "Missing Veil tool"):
                self.start()

    def test_install_failure_propagates(self):
        with patch("subprocess.run", side_effect=subprocess.CalledProcessError(1, "elan-init")) as run:
            with self.assertRaises(subprocess.CalledProcessError):
                self.start()
            run.assert_called_once()


if __name__ == "__main__":
    unittest.main()
