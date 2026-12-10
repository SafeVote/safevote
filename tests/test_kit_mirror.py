"""Whole-kit transfer with an external pin and no access to the original afterward."""
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import kit_inventory
import kit_mirror

COMMIT = "7a" * 20


class MirrorTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.source = self.base / "kit"
        self.destination = self.base / "second copy"
        (self.source / "npm").mkdir(parents=True)
        (self.source / "empty").mkdir()
        (self.source / "npm/inventory.json").write_bytes(b"package list")
        self.payload = self.source / ".archive"
        self.payload.write_bytes(b"original bytes")
        self.digest = kit_inventory.write(self.source, COMMIT)

    def test_independent_after_source_loss(self):
        target = self.base / "new folder" / "copy"
        self.assertEqual(kit_mirror.copy_verified(self.source, target, self.digest), COMMIT)
        for name in ("inventory.json", "npm/inventory.json", ".archive"):
            self.assertFalse((self.source / name).samefile(target / name))
        self.payload.write_bytes(b"changed")
        shutil.rmtree(self.source)
        self.assertEqual(kit_inventory.verify(target, self.digest), COMMIT)
        self.assertEqual((target / ".archive").read_bytes(), b"original bytes")
        self.assertTrue((target / "empty").is_dir())

    def test_untrusted_or_changed_source(self):
        for pin in ("", self.digest.upper(), "0" * 64):
            with self.subTest(pin=pin), self.assertRaises(ValueError):
                kit_mirror.copy_verified(self.source, self.destination, pin)
        self.payload.write_bytes(b"changed")
        with self.assertRaises(ValueError):
            kit_mirror.copy_verified(self.source, self.destination, self.digest)
        self.assertEqual(list(self.base.iterdir()), [self.source])

    def test_aliases_overwrites_and_redirects(self):
        existing = self.base / "existing"
        existing.mkdir()
        alias = self.base / "alias"
        alias.symlink_to(self.source)
        dangling = self.base / "dangling"
        dangling.symlink_to(self.destination)
        redirect = self.base / "redirect"
        redirect.symlink_to(existing)
        for target in (self.source, self.source / "missing/new", self.payload, existing, alias,
                       alias / "nested", dangling, redirect / "new"):
            with self.subTest(target=target), self.assertRaises(ValueError):
                kit_mirror.copy_verified(self.source, target, self.digest)
        with self.assertRaises(ValueError):
            kit_mirror.copy_verified(alias, self.destination, self.digest)
        self.assertFalse(self.destination.exists())
        self.assertTrue(dangling.is_symlink())
        self.assertEqual(list(existing.iterdir()), [])
        self.assertEqual(kit_inventory.verify(self.source, self.digest), COMMIT)

    def test_source_link_with_identical_bytes(self):
        external = self.base / "external"
        self.payload.rename(external)
        self.payload.symlink_to(external)
        with self.assertRaises(ValueError):
            kit_mirror.copy_verified(self.source, self.destination, self.digest)
        self.assertFalse(self.destination.exists())

    def test_changed_stage_is_discarded(self):
        copy = kit_mirror._copy

        def damaged(source, stage):
            copy(source, stage)
            (stage / ".archive").write_bytes(b"changed in transit")

        with patch.object(kit_mirror, "_copy", damaged), self.assertRaises(ValueError):
            kit_mirror.copy_verified(self.source, self.destination, self.digest)
        self.assertEqual(list(self.base.iterdir()), [self.source])

    def test_interrupted_copy_discards_partial_files(self):
        def interrupted(src, out, length):
            out.write(src.read(1))
            raise OSError("transfer interrupted")

        with patch.object(shutil, "copyfileobj", interrupted), self.assertRaisesRegex(
                OSError, "transfer interrupted"):
            kit_mirror.copy_verified(self.source, self.destination, self.digest)
        self.assertEqual(list(self.base.iterdir()), [self.source])
        self.assertEqual(kit_inventory.verify(self.source, self.digest), COMMIT)

    def test_competing_directory_survives_publication(self):
        publish = kit_mirror._publish

        def race(*args):
            self.destination.mkdir()
            publish(*args)

        with patch.object(kit_mirror, "_publish", race), self.assertRaises(FileExistsError):
            kit_mirror.copy_verified(self.source, self.destination, self.digest)
        self.assertEqual(os.listdir(self.destination), [])
        self.assertEqual(set(self.base.iterdir()), {self.source, self.destination})


if __name__ == "__main__":
    unittest.main()
