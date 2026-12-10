"""The trusted digest is kept outside both the original and replacement kits."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import kit_inventory as inventory

COMMIT = "ab" * 32


def sha(data):
    return hashlib.sha256(data).hexdigest()


class KitInventoryTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        self.kit = self.root / "kit"
        self.manifest = self.kit / "inventory.json"
        self.payload = self.kit / "npm" / "inventory.json"
        self.payload.parent.mkdir(parents=True)
        self.payload.write_bytes(b"nested")
        (self.kit / "empty").mkdir()
        (self.kit / ".source").write_bytes(b"archive")

    def test_independent_inventory_and_relocation(self):
        with patch("platform.system", return_value="Linux"), patch("platform.machine", return_value="aarch64"):
            digest = inventory.write(self.kit, COMMIT)
            expected = dict(version=1, commit=COMMIT, platform="Linux", arch="arm64",
                            directories=["empty", "npm"],
                            files={".source": sha(b"archive"), "npm/inventory.json": sha(b"nested")})
            self.assertEqual(json.loads(self.manifest.read_bytes()), expected)
            self.assertEqual(digest, sha(self.manifest.read_bytes()))
            other = self.root / "second copy"
            shutil.copytree(self.kit, other)
            self.assertEqual(inventory.verify(other, digest), COMMIT)
            (other / "inventory.json").unlink()
            self.assertEqual(inventory.write(other, COMMIT), digest)
            with self.assertRaises(FileExistsError):
                inventory.write(self.kit, COMMIT)

    def test_substitution_even_with_rewritten_inventory(self):
        digest = inventory.write(self.kit, COMMIT)
        self.payload.write_bytes(b"forged")
        with self.assertRaises(ValueError):
            inventory.verify(self.kit, digest)
        self.manifest.unlink()
        replacement = inventory.write(self.kit, COMMIT)
        self.assertNotEqual(replacement, digest)
        with self.assertRaises(ValueError):
            inventory.verify(self.kit, digest)

    def test_exact_tree(self):
        digest = inventory.write(self.kit, COMMIT)
        for name, change in [
            ("missing file", lambda kit: (kit / ".source").unlink()),
            ("extra file", lambda kit: (kit / "npm" / "new").touch()),
            ("missing directory", lambda kit: (kit / "empty").rmdir()),
            ("extra directory", lambda kit: (kit / "npm" / "new").mkdir()),
            ("renamed file", lambda kit: (kit / ".source").rename(kit / "source")),
            ("missing inventory", lambda kit: (kit / "inventory.json").unlink()),
        ]:
            with self.subTest(name=name):
                other = self.root / name
                shutil.copytree(self.kit, other)
                change(other)
                with self.assertRaises((ValueError, OSError)):
                    inventory.verify(other, digest)

    def test_links_and_special_files(self):
        digest = inventory.write(self.kit, COMMIT)
        other = self.root / "linked"
        other.symlink_to(self.kit)
        with self.assertRaises(ValueError):
            inventory.verify(other, digest)
        for name in ["inventory.json", "npm/inventory.json", "npm", "empty"]:
            with self.subTest(name=name):
                copy = self.root / ("copy-" + name.replace("/", "-"))
                shutil.copytree(self.kit, copy)
                path = copy / name
                if path.is_dir():
                    shutil.rmtree(path)
                else:
                    path.unlink()
                path.symlink_to(self.kit / name)
                with self.assertRaises(ValueError):
                    inventory.verify(copy, digest)
                if name != "inventory.json":
                    (copy / "inventory.json").unlink()
                    with self.assertRaises(ValueError):
                        inventory.write(copy, COMMIT)
        self.payload.unlink()
        os.mkfifo(self.payload)
        with self.assertRaises(ValueError):
            inventory.verify(self.kit, digest)
        self.manifest.unlink()
        with self.assertRaises(ValueError):
            inventory.write(self.kit, COMMIT)

    def test_digest_and_commit_syntax(self):
        for bad in [None, "", COMMIT.upper(), COMMIT + "\n", COMMIT[:41], "z" * 64]:
            with self.subTest(commit=bad), self.assertRaises(ValueError):
                inventory.write(self.kit, bad)
        digest = inventory.write(self.kit, COMMIT[:40])
        self.assertEqual(inventory.verify(self.kit, digest), COMMIT[:40])
        for bad in [None, "", digest.upper(), digest + "\n", " " + digest, digest[:-1], "0" * 64]:
            with self.subTest(pin=bad), self.assertRaises(ValueError):
                inventory.verify(self.kit, bad)

    def test_malformed_even_with_matching_digest(self):
        inventory.write(self.kit, COMMIT)
        valid = self.manifest.read_bytes()
        for data in [b"\xff", b"{", b"[]", b"{}", b'{"commit":null}', valid + b" ",
                     b'{"version":1,' + valid[1:], b'{"unexpected":1,' + valid[1:],
                     valid.replace(b'"version":1', b'"version":true'),
                     valid.replace(b"npm/inventory.json", b"../inventory.json")]:
            with self.subTest(data=data):
                self.manifest.write_bytes(data)
                with self.assertRaises(ValueError):
                    inventory.verify(self.kit, sha(data))

    def test_host_binding(self):
        with patch("platform.system", return_value="Linux"), patch("platform.machine", return_value="x86_64"):
            digest = inventory.write(self.kit, COMMIT)
        for system, arch in [("Darwin", "x86_64"), ("Linux", "arm64"), ("Windows", "x86_64"),
                             ("Linux", "mips")]:
            with self.subTest(system=system, arch=arch), patch("platform.system", return_value=system), \
                    patch("platform.machine", return_value=arch):
                with self.assertRaises(ValueError):
                    inventory.verify(self.kit, digest)
                if system == "Windows" or arch == "mips":
                    with self.assertRaises(ValueError):
                        inventory.write(self.kit, COMMIT)


if __name__ == "__main__":
    unittest.main()
