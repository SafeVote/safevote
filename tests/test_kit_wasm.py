"""Exercise the offline Wasm kit with tiny Git trees and a host SDK fixture."""

import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import kit_wasm


def git(repo, *args):
    return subprocess.check_output(
        ["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
         "-c", "core.hooksPath=/dev/null", *args], cwd=repo,
        env={"PATH": os.environ["PATH"], "GIT_CONFIG_NOSYSTEM": "1",
             "GIT_CONFIG_GLOBAL": os.devnull}, text=True).strip()


def commit(repo):
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "fixture")
    return git(repo, "rev-parse", "HEAD")


class WasmTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.kit = self.root / "kit"
        self.kit.mkdir()
        self.base = self.kit / "wasm"
        self.work = self.root / "clean work"
        self.work.mkdir()
        self.lean = self.root / "local lean"
        self.vir = self.root / "local vir"
        self.heads = []
        for repo in (self.lean, self.vir):
            repo.mkdir()
            git(repo, "init", "-q", "--template=")
            (repo / "source").write_text("not retained")
            commit(repo)
            (repo / "source").write_text(repo.name)
            (repo / "link").symlink_to("source")
            head = commit(repo)
            self.heads.append(head)
            (repo / ".git/shallow").write_text(head + "\n")
            git(repo, "config", "remote.origin.url", "unrelated-local-setting")
        self.archive = self.root / "wasi.tar.gz"
        data = b"33.0+m\nwasi-libc: 161b3195fc25\nllvm: 4434dabb6991\n"
        with tarfile.open(self.archive, "w:gz") as tar:
            member = tarfile.TarInfo("wasi-sdk-33.0-arm64-linux/VERSION")
            member.size = len(data)
            tar.addfile(member, io.BytesIO(data))
        (self.root / "wasm").mkdir()
        self.pins()
        for context in (
            patch.dict(os.environ, LEAN4_SRC=str(self.lean), LEAN_VIR_SRC=str(self.vir),
                       WASI_SDK_ARCHIVE=str(self.archive)),
            patch("platform.system", return_value="Linux"),
            patch("platform.machine", return_value="aarch64"),
        ):
            context.start()
            self.addCleanup(context.stop)

    def pins(self):
        digest = hashlib.sha256(self.archive.read_bytes()).hexdigest()
        (self.root / "wasm/build.py").write_text(
            f'LEAN = "{self.heads[0]}"\nVIR = "{self.heads[1]}"\n'
            f'SDK_DIGESTS = {{"arm64-linux": "{digest}"}}\n'
            'raise RuntimeError("Do not run the build to inspect its pins")\n')

    def test_independent_replay(self):
        kit_wasm.acquire(self.root, self.kit)
        info = json.loads((self.base / "inventory.json").read_text())
        self.assertEqual(info["sources"]["lean4"]["commit"], self.heads[0])
        shutil.rmtree(self.lean)
        shutil.rmtree(self.vir)
        self.archive.unlink()
        with patch.dict(os.environ, GIT_DIR="/missing", GIT_OBJECT_DIRECTORY="/missing",
                        GIT_ALTERNATE_OBJECT_DIRECTORIES="/missing", GIT_ALLOW_PROTOCOL=""):
            kit_wasm.verify(self.root, self.kit)
            paths = kit_wasm.prepare(self.root, self.kit, self.work)
        for variable, head in zip(("LEAN4_SRC", "LEAN_VIR_SRC"), self.heads):
            repo = Path(paths[variable])
            self.assertEqual(git(repo, "rev-parse", "HEAD"), head)
            self.assertEqual(git(repo, "rev-list", "--all", "--count"), "1")
            self.assertFalse(git(repo, "status", "--porcelain"))
            self.assertFalse(git(repo, "remote"))
            self.assertFalse((repo / ".git/objects/info/alternates").exists())
            self.assertEqual((repo / "link").read_bytes(), (repo / "source").read_bytes())
        self.assertTrue((Path(paths["WASI_SDK_PATH"]) / "VERSION").is_file())

    def test_dirty_source(self):
        (self.lean / "source").write_text("changed")
        with self.assertRaisesRegex(ValueError, "Dirty checkout"):
            kit_wasm.acquire(self.root, self.kit)

    def test_wrong_revision(self):
        self.heads[0] = "a" * 40
        self.pins()
        with self.assertRaisesRegex(ValueError, "Wrong revision"):
            kit_wasm.acquire(self.root, self.kit)

    def test_changed_sdk(self):
        self.archive.write_bytes(b"not pinned")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            kit_wasm.acquire(self.root, self.kit)

    def test_offline_refusals(self):
        kit_wasm.acquire(self.root, self.kit)
        for name in ("lean4.pack", "lean-vir.pack", "inventory.json", "wasi-sdk-33.0-arm64-linux.tar.gz"):
            with self.subTest(name=name):
                path = self.base / name
                data = path.read_bytes()
                path.write_bytes(data + b"extra")
                with self.assertRaises(ValueError):
                    kit_wasm.verify(self.root, self.kit)
                path.write_bytes(data)
        (self.base / "extra").symlink_to(self.archive)
        with self.assertRaises(ValueError):
            kit_wasm.prepare(self.root, self.kit, self.work)

    def test_external_pointer(self):
        (self.lean / "link").unlink()
        (self.lean / "link").symlink_to("../other")
        self.heads[0] = commit(self.lean)
        self.pins()
        kit_wasm.acquire(self.root, self.kit)
        with self.assertRaisesRegex(ValueError, "External symlink"):
            kit_wasm.verify(self.root, self.kit)


if __name__ == "__main__":
    unittest.main()
