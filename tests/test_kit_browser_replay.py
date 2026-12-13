"""Check the browser replay's input boundaries before it invokes the restored tools."""
import base64
from contextlib import ExitStack, redirect_stdout
import hashlib
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import replay_kit_browsers as replay


class BrowserReplayTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        repo = root / "repo"
        self.kit, self.out = root / "kit", root / "replay"
        self.kit.mkdir()
        repo.mkdir()
        git = ["git", "-C", str(repo), "-c", "core.hooksPath=/dev/null",
               "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
               "-c", "commit.gpgSign=false"]
        subprocess.run([*git, "init", "-q"], check=True)
        (repo / "tests").mkdir()
        (repo / "tests/replay_kit_browsers.ts").write_bytes(b"original source\n")
        subprocess.run([*git, "add", "tests"], check=True)
        subprocess.run([*git, "commit", "-qm", "fixture"], check=True)
        commit = replay.kit_source.acquire(repo, self.kit)
        self.digest = replay.kit_inventory.write(self.kit, commit)
        self.built = replay.kit_source.prepare(repo, self.kit, root)
        self.page = self.built / replay.PAGE
        self.wasm = self.built / "build/wasm/format2.wasm"
        self.page.parent.mkdir(parents=True)
        self.wasm.parent.mkdir()
        module = b"\0asm\x01\0\0\0"
        self.wasm.write_bytes(module)
        self.page.write_bytes(b"<p>" + base64.b64encode(module) + b"</p>")
        report = {"files": {"web": {replay.PAGE: hashlib.sha256(self.page.read_bytes()).hexdigest()}},
                  "reactors": {"format2": {"sha256": hashlib.sha256(module).hexdigest()}}}
        self.manifest = self.built / "build/manifest.json"
        self.manifest.write_text(json.dumps(report))
        stack = ExitStack()
        self.addCleanup(stack.close)
        stack.enter_context(patch.object(replay.kit_manifest, "verify"))
        stack.enter_context(patch.object(replay, "restore_node", side_effect=lambda s, k, w: w / "node"))
        stack.enter_context(patch.object(replay, "tests_cache", side_effect=lambda s, k, w: w / "cache"))
        self.launch = stack.enter_context(patch.object(replay.subprocess, "run",
                                                      side_effect=AssertionError("unexpected launch")))

    def run_replay(self, output=None):
        replay.replay(self.kit, self.digest, self.built, output or self.out)

    def test_page_and_wasm_must_match_before_launch(self):
        approved = self.page.read_bytes()
        self.page.write_bytes(approved + b"changed")
        with self.assertRaisesRegex(ValueError, "page differs"):
            self.run_replay()
        self.assertFalse(self.out.exists())
        self.page.write_bytes(approved)
        self.wasm.write_bytes(self.wasm.read_bytes() + b"changed")
        with self.assertRaisesRegex(ValueError, "does not contain the rebuilt verifier"):
            self.run_replay()
        self.assertFalse(self.out.exists())
        # A page and wasm changed together must still match the reactor digest.
        updated = base64.b64encode(self.wasm.read_bytes())
        self.page.write_bytes(updated)
        report = json.loads(self.manifest.read_bytes())
        report["files"]["web"][replay.PAGE] = hashlib.sha256(updated).hexdigest()
        self.manifest.write_text(json.dumps(report))
        with self.assertRaisesRegex(ValueError, "manifest reactor"):
            self.run_replay()
        self.assertFalse(self.out.exists())
        self.launch.assert_not_called()

    def test_changed_archived_or_rebuilt_source(self):
        script = self.built / "tests/replay_kit_browsers.ts"
        script.write_text("changed in build")
        with self.assertRaisesRegex(ValueError, "Changed tracked build input"):
            self.run_replay()
        script.write_bytes(b"original source\n")
        with (self.kit / "source/source.tar").open("ab") as archive:
            archive.write(b"changed in kit")
        with self.assertRaisesRegex(ValueError, "Kit contents"):
            self.run_replay()
        self.launch.assert_not_called()
        self.assertFalse(self.out.exists())

    def test_opt_out_refused_before_launch(self):
        with self.assertRaisesRegex(ValueError, "SAFEVOTE_KIT_BROWSERS"):
            self.run_replay()
        self.launch.assert_not_called()
        self.assertFalse(self.out.exists())

    def test_fresh_destination_outside_inputs(self):
        self.out.mkdir()
        kept = self.out / "keep"
        kept.write_text("existing")
        for path in (self.out, self.built / "fresh", self.kit / "fresh"):
            with self.subTest(path=path), self.assertRaisesRegex(ValueError, "fresh output"):
                self.run_replay(path)
        self.assertEqual(kept.read_text(), "existing")
        self.assertFalse((self.kit / "fresh").exists())
        self.assertFalse((self.built / "fresh").exists())
        self.launch.assert_not_called()

    def test_only_engines_persist_after_an_isolated_launch(self):
        def prepare(source, kit, target):
            self.assertEqual(target, self.out / "engines")
            target.mkdir()
            return target

        def launch(command, *, cwd, env, **kwargs):
            self.assertIn(self.out, cwd.parents)
            self.assertIn(self.out, Path(env["HOME"]).parents)
            self.assertEqual(env["PLAYWRIGHT_BROWSERS_PATH"], str(self.out / "engines"))
            self.assertTrue(Path(env["TMPDIR"]).is_dir())
            if command[-1] == "tests/replay_kit_browsers.ts":
                self.assertEqual((cwd / replay.PAGE).read_bytes(), self.page.read_bytes())

        self.launch.side_effect = launch
        with (patch.object(replay.kit_browsers, "prepare", side_effect=prepare),
              patch.object(replay.kit_browsers, "verify_tree") as verified,
              redirect_stdout(io.StringIO())):
            self.run_replay()
        self.assertEqual(self.launch.call_count, 2)
        verified.assert_called_once()
        self.assertEqual(list(self.out.iterdir()), [self.out / "engines"])


if __name__ == "__main__":
    unittest.main()
