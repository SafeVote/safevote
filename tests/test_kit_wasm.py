"""Exercise the offline Wasm kit with tiny Git trees and a host SDK fixture."""

import hashlib
import io
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import kit_build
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
            member = tarfile.TarInfo("wasi-sdk-33.0-arm64-linux/bin/llvm-objdump")
            member.mode = 0o755
            member.size = len(b"SDK tool")
            tar.addfile(member, io.BytesIO(b"SDK tool"))
        self.sysroot = self.root / "local WASI sysroot.tar.gz"
        self.sysroot_bytes = b"pinned universal sysroot fixture"
        self.sysroot.write_bytes(self.sysroot_bytes)
        self.retained_sysroot = self.base / "wasi-sysroot-33.0+m.tar.gz"
        self.revision = "c" * 40
        self.hacl = self.root / "local HACL.tar.gz"
        self.hacl_bytes = b"pinned HACL* archive fixture"
        self.hacl.write_bytes(self.hacl_bytes)
        self.packed = self.base / f"hacl-{self.revision}.tar.gz"
        (self.root / "wasm").mkdir()
        self.pins()
        for context in (
            patch.dict(os.environ, LEAN4_SRC=str(self.lean), LEAN_VIR_SRC=str(self.vir),
                       WASI_SDK_ARCHIVE=str(self.archive), HACL=str(self.hacl),
                       WASI_SYSROOT_ARCHIVE=str(self.sysroot)),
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
            'SYSROOT = "wasi-sysroot-33.0+m"\n'
            f'SYSROOT_SHA256 = "{hashlib.sha256(self.sysroot_bytes).hexdigest()}"\n'
            f'HACL = "{self.revision}"\n'
            f'HACL_SHA256 = "{hashlib.sha256(self.hacl_bytes).hexdigest()}"\n'
            'raise RuntimeError("Do not run the build to inspect its pins")\n')

    def test_independent_replay(self):
        kit_wasm.acquire(self.root, self.kit)
        info = json.loads((self.base / "inventory.json").read_text())
        self.assertEqual(info["sources"]["lean4"]["commit"], self.heads[0])
        self.assertEqual(info["hacl"], {
            "commit": self.revision, "archive": self.packed.name,
            "url": "https://codeload.github.com/hacl-star/hacl-star/tar.gz/" + self.revision,
            "sha256": hashlib.sha256(self.hacl_bytes).hexdigest(),
        })
        self.assertEqual(info["sysroot"], {
            "archive": self.retained_sysroot.name,
            "url": "https://github.com/WebAssembly/wasi-sdk/releases/download/"
                   "wasi-sdk-33/wasi-sysroot-33.0%2Bm.tar.gz",
            "sha256": hashlib.sha256(self.sysroot_bytes).hexdigest(),
        })
        self.sysroot.unlink()
        self.hacl.unlink()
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
        checker = Path(__file__).resolve().parents[1] / "wasm/check-draft-routing.py"
        objdump = runpy.run_path(str(checker))["objdump_path"]
        with patch.dict(os.environ, paths):
            tool = objdump(self.work / "build")
            self.assertEqual(tool, Path(paths["WASI_SDK_PATH"]) / "bin/llvm-objdump")
            self.assertTrue(os.access(tool, os.X_OK))
            self.assertEqual(tool.read_bytes(), b"SDK tool")
        self.assertEqual(Path(paths["WASI_SYSROOT_ARCHIVE"]), self.retained_sysroot)
        self.assertEqual(self.retained_sysroot.read_bytes(), self.sysroot_bytes)
        self.assertEqual(Path(paths["HACL"]), self.packed)
        self.assertEqual(self.packed.read_bytes(), self.hacl_bytes)

    def test_prepared_inputs_include_ignored_files_and_exact_links(self):
        kit_wasm.acquire(self.root, self.kit)
        paths = kit_wasm.prepare(self.root, self.kit, self.work)
        root = self.work / "wasm"
        lean, vir = Path(paths["LEAN4_SRC"]), Path(paths["LEAN_VIR_SRC"])
        tool = Path(paths["WASI_SDK_PATH"]) / "bin/llvm-objdump"
        (lean / ".git/info").mkdir(exist_ok=True)
        (lean / ".git/info/exclude").write_text("extra.h\n")
        before = kit_build.wasm_inputs(root)
        extra = lean / "extra.h"
        extra.touch()
        self.assertFalse(git(lean, "status", "--porcelain"))
        self.assertNotEqual(kit_build.wasm_inputs(root), before)
        extra.unlink()
        self.assertEqual(kit_build.wasm_inputs(root), before)

        # The same bytes at the end of a different link must still fail.
        link = vir / "link"
        link.unlink()
        link.symlink_to("./source")
        self.assertNotEqual(kit_build.wasm_inputs(root), before)
        link.unlink()
        link.symlink_to("source")
        mode = tool.stat().st_mode
        tool.chmod(0o600)
        self.assertNotEqual(kit_build.wasm_inputs(root), before)
        tool.chmod(mode)
        self.assertEqual(kit_build.wasm_inputs(root), before)
        tool.write_bytes(b"SDK edit")
        self.assertNotEqual(kit_build.wasm_inputs(root), before)
        tool.unlink()
        self.assertNotEqual(kit_build.wasm_inputs(root), before)
        os.mkfifo(tool)
        with self.assertRaisesRegex(ValueError, "unexpected prepared Wasm input"):
            kit_build.wasm_inputs(root)

    def test_fetch_pinned_sysroot_and_hacl(self):
        run = subprocess.run
        downloads = []

        def collect(args, **kwargs):
            if args[0] != "curl":
                return run(args, **kwargs)
            downloads.append(args[-1])
            content = self.sysroot_bytes if "wasi-sysroot" in args[-1] else self.hacl_bytes
            Path(args[args.index("-o") + 1]).write_bytes(content)

        with patch.dict(os.environ), patch("subprocess.run", side_effect=collect):
            del os.environ["WASI_SYSROOT_ARCHIVE"]
            del os.environ["HACL"]
            kit_wasm.acquire(self.root, self.kit)
            kit_wasm.verify(self.root, self.kit)
        self.assertEqual(self.retained_sysroot.read_bytes(), self.sysroot_bytes)
        self.assertEqual(downloads, [
            "https://github.com/WebAssembly/wasi-sdk/releases/download/"
            "wasi-sdk-33/wasi-sysroot-33.0%2Bm.tar.gz",
            "https://codeload.github.com/hacl-star/hacl-star/tar.gz/" + self.revision])
        self.assertEqual(self.packed.read_bytes(), self.hacl_bytes)

    def test_sysroot_must_match_archived_source_pins(self):
        self.check_archive("sysroot", self.retained_sysroot, self.sysroot)

    def test_hacl_must_match_archived_source_pins(self):
        self.check_archive("hacl", self.packed, self.hacl)

    def check_archive(self, key, packed, source):
        kit_wasm.acquire(self.root, self.kit)
        inventory = self.base / "inventory.json"
        original = inventory.read_bytes()
        packed.write_bytes(b"substitute")
        with self.assertRaisesRegex(ValueError, "SHA-256"), \
                patch("subprocess.run", side_effect=AssertionError("unverified extraction")):
            kit_wasm.prepare(self.root, self.kit, self.work)
        forged = json.loads(original)
        forged[key]["sha256"] = hashlib.sha256(packed.read_bytes()).hexdigest()
        inventory.write_bytes(kit_wasm._inventory(forged))
        with self.assertRaisesRegex(ValueError, "inventory"):
            kit_wasm.verify(self.root, self.kit)
        inventory.write_bytes(original)
        packed.unlink()
        with self.assertRaisesRegex(ValueError, "inventory"):
            kit_wasm.verify(self.root, self.kit)
        packed.symlink_to(source)
        with self.assertRaisesRegex(ValueError, "inventory"):
            kit_wasm.verify(self.root, self.kit)

    def test_changed_sysroot_during_collection(self):
        self.sysroot.write_bytes(b"wrong archive")
        with self.assertRaisesRegex(ValueError, "WASI sysroot archive failed SHA-256"):
            kit_wasm.acquire(self.root, self.kit)
        self.assertFalse((self.base / "inventory.json").exists())

    def test_changed_hacl_during_collection(self):
        self.hacl.write_bytes(b"wrong archive")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            kit_wasm.acquire(self.root, self.kit)
        self.assertFalse((self.base / "inventory.json").exists())

    def test_missing_or_invalid_archive_pins(self):
        path = self.root / "wasm/build.py"
        original = path.read_text()
        for key in ("HACL", "HACL_SHA256", "SYSROOT", "SYSROOT_SHA256"):
            error = "sysroot" if key.startswith("SYSROOT") else "HACL"
            for change in ("MISSING = ", key + ' = "Z" '):
                path.write_text(original.replace(key + " = ", change))
                with self.subTest(key=key, change=change), self.assertRaisesRegex(ValueError, error):
                    kit_wasm.acquire(self.root, self.kit)
                self.assertFalse(self.base.exists())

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
        for name in ("lean4.pack", "lean-vir.pack", "inventory.json", self.packed.name,
                     self.retained_sysroot.name, "wasi-sdk-33.0-arm64-linux.tar.gz"):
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
