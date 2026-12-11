"""Offline bootstrap using miniature host archives and the real tar and zstd."""

import hashlib
import io
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import kit_toolchain as tools


def archive(names: tuple[str, ...], compressed: bool) -> bytes:
    data = io.BytesIO()
    with tarfile.open(fileobj=data, mode="w:gz" if compressed else "w") as tar:
        for name in names:
            script = f"#!/bin/sh\necho kit-{name}\n".encode()
            info = tarfile.TarInfo(f"release/bin/{name}")
            info.mode = 0o755
            info.size = len(script)
            tar.addfile(info, io.BytesIO(script))
    if compressed:
        return data.getvalue()
    return subprocess.check_output(["zstd", "-qc"], input=data.getvalue())


class ToolchainTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.kit = self.root / "kit"
        self.work = self.root / "clean work"
        self.cache = self.root / "downloads"
        self.cache.mkdir()
        (self.root / "specs").mkdir()
        (self.root / "scripts").mkdir()
        for name in (".node-version", "lean-toolchain", "specs/package.json"):
            shutil.copyfile(ROOT / name, self.root / name)
        node, lean, elan = tools._releases(ROOT)
        for url, data, pins in (
            (node, archive(("node", "npm"), True), "node-toolchain.sha256"),
            (lean, archive(("lean", "lake"), False), "lean-toolchain.sha256"),
            (elan, archive(("elan-init",), True), "scripts/kit_elan.sha256"),
        ):
            (self.cache / Path(url).name).write_bytes(data)
            digest = hashlib.sha256(data).hexdigest()
            (self.root / pins).write_text(f"{digest}  {url}\n")
        self.directory = self.kit / "toolchain"
        self.node = self.directory / Path(node).name
        self.lean = self.directory / Path(lean).name
        self.elan = self.directory / Path(elan).name

    def acquire(self):
        with patch.dict(os.environ, SAFEVOTE_KIT_DOWNLOADS=str(self.cache)), \
                patch("subprocess.run", side_effect=AssertionError("unexpected network")):
            tools.acquire(self.root, self.kit)

    def test_fresh_offline_install(self):
        self.acquire()
        shutil.rmtree(self.cache)
        tools.verify(self.root, self.kit)
        env = tools.prepare(self.root, self.kit, self.work)
        self.assertFalse(list(self.work.rglob("elan-init")))
        pins = (self.root / "scripts/kit_elan.sha256").read_bytes()
        self.assertIn(pins, (self.directory / "SHA256SUMS").read_bytes())
        self.assertTrue(Path(env["LAKE"]).is_absolute())
        self.assertEqual(shutil.which("lake", path=env["PATH"]), env["LAKE"])
        for program in ("node", "npm", "lean", "lake", env["LAKE"]):
            output = subprocess.check_output([program], env=env, text=True)
            self.assertEqual(output, f"kit-{Path(program).name}\n")
        with self.assertRaises(FileExistsError):
            tools.prepare(self.root, self.kit, self.work)

    def test_reject_before_extracting_either_release(self):
        self.acquire()
        self.lean.write_bytes(self.node.read_bytes())
        with patch("subprocess.run", side_effect=AssertionError("unverified extraction")):
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                tools.prepare(self.root, self.kit, self.work)
        self.assertFalse((self.work / "toolchain/node").exists())

    def test_wrong_cache_never_falls_back_to_network(self):
        (self.cache / self.node.name).write_bytes(b"wrong")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            self.acquire()

    def test_veil_bootstrap_cache_and_offline_verification(self):
        cached = self.cache / self.elan.name
        original = cached.read_bytes()
        cached.write_bytes(b"substitute")
        with self.assertRaisesRegex(ValueError, "SHA-256 mismatch for elan-"):
            self.acquire()
        shutil.rmtree(self.kit)
        cached.write_bytes(original)
        self.acquire()
        shutil.rmtree(self.cache)
        self.elan.write_bytes(self.node.read_bytes())
        with patch("subprocess.run", side_effect=AssertionError("unexpected extraction or network")):
            with self.assertRaisesRegex(ValueError, "SHA-256 mismatch for elan-"):
                tools.verify(self.root, self.kit)
            with self.assertRaisesRegex(ValueError, "SHA-256 mismatch for elan-"):
                tools.prepare(self.root, self.kit, self.work)
            self.elan.unlink()
            with self.assertRaisesRegex(ValueError, "Unexpected toolchain"):
                tools.verify(self.root, self.kit)

    def test_quint_upgrade_requires_review(self):
        (self.root / "specs/package.json").write_text(
            '{"devDependencies":{"@informalsystems/quint":"0.36.0"}}')
        with self.assertRaisesRegex(ValueError, "Veil bootstrap pins"):
            self.acquire()

    def test_exact_inventory_and_provenance(self):
        self.acquire()
        extra = self.directory / "extra"
        extra.touch()
        with self.assertRaises(ValueError):
            tools.verify(self.root, self.kit)
        extra.unlink()
        self.node.unlink()
        with self.assertRaises(ValueError):
            tools.verify(self.root, self.kit)
        self.node.symlink_to(self.cache / self.node.name)
        with self.assertRaises(ValueError):
            tools.verify(self.root, self.kit)
        self.node.unlink()
        shutil.copyfile(self.cache / self.node.name, self.node)
        (self.directory / "SHA256SUMS").write_bytes(b"")
        with self.assertRaisesRegex(ValueError, "provenance"):
            tools.verify(self.root, self.kit)

    def test_ambiguous_or_changed_source_pins(self):
        self.acquire()
        pins = self.root / "node-toolchain.sha256"
        original = pins.read_bytes()
        for changed in (original * 2, original[:64] + b"  https://example.org/untrusted\n",
                        b"0" * 64 + original[64:]):
            pins.write_bytes(changed)
            with self.assertRaises(ValueError):
                tools.verify(self.root, self.kit)


class PlatformTests(unittest.TestCase):
    def test_platform_pins(self):
        for system in ("Linux", "Darwin"):
            for machine, node_arch, lean_arch in (
                ("x86_64", "x64", ""),
                ("arm64", "arm64", "_aarch64"),
                ("aarch64", "arm64", "_aarch64"),
            ):
                with patch("platform.system", return_value=system), \
                        patch("platform.machine", return_value=machine):
                    node, lean, elan = tools._releases(ROOT)
                    self.assertTrue(node.endswith(f"-{system.lower()}-{node_arch}.tar.gz"))
                    self.assertTrue(lean.endswith(f"-{system.lower()}{lean_arch}.tar.zst"))
                    cpu = "x86_64" if machine == "x86_64" else "aarch64"
                    target = "apple-darwin" if system == "Darwin" else "unknown-linux-gnu"
                    self.assertTrue(elan.endswith(f"/v4.2.4/elan-{cpu}-{target}.tar.gz"))
        with patch("platform.machine", return_value="unsupported"):
            with self.assertRaises(ValueError):
                tools._releases(ROOT)


if __name__ == "__main__":
    unittest.main()
