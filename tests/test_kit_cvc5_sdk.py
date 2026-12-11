"""Cold, optional macOS compiler input collection and route selection (synthetic SDK)."""
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import kit_cvc5_sdk as sdk
import kit_inventory


class Headers(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.kit, self.work = self.root / "kit", self.root / "work with spaces"
        (self.kit / "veil").mkdir(parents=True)
        (self.root / "scripts").mkdir()
        self.commands = self.work / "commands"
        self.commands.mkdir(parents=True)
        self.lean = self.work / "toolchain/veil-lean"
        (self.lean / "bin").mkdir(parents=True)
        (self.lean / "include/clang").mkdir(parents=True)
        (self.lean / "include/clang/stddef.h").write_text("built in")
        self.clang = self.lean / "bin/clang"
        self.clang.write_text("#!/bin/sh\nprintf '%s\\n' \"$@\"\n")
        self.clang.chmod(0o700)
        self.selected = self.root / "sdk"
        self.include = self.selected / "usr/include"
        (self.include / "c++/v1").mkdir(parents=True)
        (self.include / "c++/v1/vector").write_bytes(b"reviewed vector")
        (self.include / "vector-alias").symlink_to("c++/v1/vector")
        (self.selected / "SDKSettings.json").write_bytes(b"reviewed SDK")
        (self.include / "external-file").symlink_to(self.clang)
        (self.include / "external-directory").symlink_to(self.lean)
        original = self.root / "reviewed.zip"
        sdk.pack(self.selected, original)
        self.pin = self.root / "scripts/kit_cvc5_sdk.sha256"
        self.pin.write_text(hashlib.sha256(original.read_bytes()).hexdigest() + "  " + sdk.ARCHIVE + "\n")
        self.enter(patch.object(sdk, "_host", return_value=("Darwin", "arm64")))
        self.enter(patch.dict(os.environ, SAFEVOTE_KIT_CVC5_SDK=str(self.selected)))

    def enter(self, manager):
        manager.start()
        self.addCleanup(manager.stop)

    def test_restored_compiler_does_not_need_the_collection_sdk(self):
        sdk.acquire(self.root, self.kit)
        shutil.rmtree(self.selected)
        sdk.prepare(self.root, self.kit, self.work, self.commands)
        retained = self.work / sdk.DIRECTORY
        self.assertEqual((retained / "usr/include/vector-alias").read_bytes(), b"reviewed vector")
        self.assertFalse((retained / "usr/include/external-file").exists())
        self.assertFalse((retained / "usr/include/external-directory").exists())
        args = subprocess.check_output([self.commands / "clang", "-c", "a file.cpp"], text=True).splitlines()
        self.assertEqual(args, ["--no-default-config", "--target=arm64-apple-macosx14.0",
                                f"-ffile-prefix-map={self.work}=.", "-fno-modules", "-nostdinc", "-nostdinc++",
                                "-isysroot", str(retained), "-isystem", str(retained / "usr/include/c++/v1"),
                                "-isystem", str(self.lean / "include/clang"), "-isystem",
                                str(retained / "usr/include"), "-c", "a file.cpp"])

    def test_refuse_changed_input_or_missing_pinned_compiler(self):
        sdk.acquire(self.root, self.kit)
        self.clang.unlink()
        with self.assertRaisesRegex(ValueError, "missing kit Clang"):
            sdk.prepare(self.root, self.kit, self.work, self.commands)
        archive = self.kit / sdk.DIRECTORY / sdk.ARCHIVE
        archive.write_bytes(archive.read_bytes() + b"x")
        with self.assertRaisesRegex(ValueError, "source pin"):
            sdk.prepare(self.root, self.kit, self.work, self.commands)
        self.assertFalse((self.commands / "clang").exists())

    def test_collection_refuses_wrong_sdk_or_host(self):
        (self.include / "c++/v1/vector").write_bytes(b"different SDK")
        with self.assertRaisesRegex(ValueError, "source pin"):
            sdk.acquire(self.root, self.kit)
        with patch.object(sdk, "_host", return_value=("Linux", "arm64")), self.assertRaisesRegex(ValueError, "macOS"):
            sdk.acquire(self.root, self.kit)

    def test_removing_sdk_cannot_downgrade_an_approved_kit(self):
        sdk.acquire(self.root, self.kit)
        digest = kit_inventory.write(self.kit, "a" * 40)
        shutil.rmtree(self.kit / sdk.DIRECTORY)
        with self.assertRaisesRegex(ValueError, "Kit contents"):
            kit_inventory.verify(self.kit, digest)

    def test_ordinary_kit_preserves_host_compiler(self):
        with patch.dict(os.environ, {}, clear=True):
            sdk.acquire(self.root, self.kit)
        sdk.prepare(self.root, self.kit, self.work, self.commands)
        self.assertFalse((self.commands / "clang").exists())


if __name__ == "__main__":
    unittest.main()
