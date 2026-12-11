"""Retain a miniature twelve-package Veil workspace without network access."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "tests"))
import kit_npm
import kit_veil
from test_kit_npm import locked, tarball
import kit_wasm


def git(repo, *args):
    return kit_wasm._git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                         *args).decode().strip()


def commit(repo):
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "fixture")
    return git(repo, "rev-parse", "HEAD")


def quint(root, kit, pins, library):
    entries = [{"name": name, "type": "git", "url": info["url"], "rev": info["commit"]}
               for name, info in pins["sources"].items()]
    files = {"dist/src/lean/lean-toolchain": (pins["lean"] + "\n").encode(),
             "dist/src/lean/lakefile.lean": b"import Lake\n",
             "dist/src/lean/lake-manifest.json": json.dumps({"packages": entries}).encode()}
    pins["sha256"] = {k: hashlib.sha256(v).hexdigest() for k, v in files.items()}
    (root / "scripts/kit_veil.json").write_text(json.dumps(pins))
    name = "@informalsystems/quint"
    data = tarball(name, version=pins["quint"], extra=[*files.items(), *library])
    for tree in kit_npm.TREES:
        project = root / tree
        project.mkdir(exist_ok=True, parents=True)
        manifest = {}
        packages = {"": manifest}
        if tree == "specs":
            manifest["devDependencies"] = {name: pins["quint"]}
            packages["node_modules/" + name] = {
                **locked(name, data), "version": pins["quint"],
                "resolved": "https://registry.npmjs.org/@informalsystems/quint/-/quint-0.35.0.tgz",
            }
        (project / "package.json").write_text(json.dumps(manifest))
        (project / "package-lock.json").write_text(json.dumps({"lockfileVersion": 3, "packages": packages}))
    (kit / "npm").mkdir(exist_ok=True)
    (kit / "npm" / (hashlib.sha512(data).hexdigest() + ".tgz")).write_bytes(data)


class VeilKit(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.base = Path(tmp.name).resolve()
        cls.source = cls.base / "archived source"
        pins = json.loads((ROOT / "scripts/kit_veil.json").read_bytes())
        cls.pins = cls.source / "scripts/kit_veil.json"
        cls.pins.parent.mkdir(parents=True)
        cls.cache = cls.base / "local packages"
        cls.cache.mkdir()
        seed = cls.base / "seed"
        kit_wasm._init(seed)
        (seed / "source").write_text("history")
        commit(seed)
        (seed / ".gitignore").write_text(".lake/\n")
        (seed / "source").write_text("pinned")
        head = commit(seed)
        git(seed, "remote", "add", "origin", "file:///unused")
        (seed / ".lake").mkdir()
        (seed / ".lake/local").write_text("not retained")
        for name, info in pins["sources"].items():
            folder = cls.cache / name
            shutil.copytree(seed, folder)
            info["commit"] = head
            if name == "veil":
                (folder / ".agents/skills").mkdir(parents=True)
                (folder / ".agents/skills/example").write_text("tracked")
                (folder / ".claude").mkdir()
                (folder / ".claude/skills").symlink_to("../.agents/skills")
                info["commit"] = commit(folder)
        cls.saved = cls.base / "kit"
        cls.saved.mkdir()
        quint(cls.source, cls.saved, pins, [("dist/src/lean/Quint.lean", b"import Quint.Test"),
                                          ("dist/src/lean/Quint/Test.lean", b"-- module"),
                                          ("dist/src/lean/unrelated", b"ignored")])
        with patch.dict(os.environ, SAFEVOTE_KIT_VEIL_PACKAGES=str(cls.cache)):
            kit_veil.acquire(cls.source, cls.saved)
        shutil.rmtree(cls.cache)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.work = Path(tmp.name).resolve()
        self.kit = self.work / "kit"
        shutil.copytree(self.saved, self.kit)
        self.files = self.kit / "veil"

    def test_verified_restore_without_original(self):
        with patch.dict(os.environ, SAFEVOTE_KIT_VEIL_PACKAGES="/missing",
                        GIT_DIR="/missing", GIT_OBJECT_DIRECTORY="/missing"):
            kit_veil.verify(self.source, self.kit)
            self.assertEqual(kit_veil.prepare(self.source, self.kit, self.work), {})
        sources = json.loads(self.pins.read_bytes())["sources"]
        workspace = self.work / "veil"
        self.assertEqual((workspace / "Quint.lean").read_bytes(), b"import Quint.Test")
        self.assertEqual((workspace / "Quint/Test.lean").read_bytes(), b"-- module")
        self.assertFalse((workspace / "unrelated").exists())
        self.assertEqual((workspace / "lean-toolchain").read_text(), "leanprover/lean4:v4.35.0\n")
        packages = workspace / ".lake/packages"
        self.assertEqual({path.name for path in packages.iterdir()}, sources.keys())
        for name, info in sources.items():
            repo = packages / name
            self.assertEqual(git(repo, "rev-parse", "HEAD"), info["commit"])
            self.assertEqual(git(repo, "rev-list", "--count", "--all"), "1")
            self.assertEqual(git(repo, "remote", "get-url", "origin"), info["url"])
            self.assertFalse((repo / ".lake").exists())
            self.assertFalse((repo / ".git/objects/info/alternates").exists())
        self.assertEqual((packages / "veil/.claude/skills/example").read_text(), "tracked")

    def test_unrequested_and_missing(self):
        shutil.rmtree(self.files)
        with patch.dict(os.environ):
            os.environ.pop("SAFEVOTE_KIT_VEIL_PACKAGES", None)
            kit_veil.acquire(self.source, self.kit)
        kit_veil.verify(self.source, self.kit)
        kit_veil.prepare(self.source, self.kit, self.work)
        self.assertFalse((self.work / "veil").exists())
        for missing in ("", str(self.cache)):
            with patch.dict(os.environ, SAFEVOTE_KIT_VEIL_PACKAGES=missing):
                with self.assertRaisesRegex(ValueError, "packages directory"):
                    kit_veil.acquire(self.source, self.kit)
        self.files.symlink_to(self.cache)
        with self.assertRaisesRegex(ValueError, "inventory"):
            kit_veil.verify(self.source, self.kit)

    def test_dirty_or_wrong_revision_stops_collection(self):
        cache = self.work / "cache"
        shutil.copytree(self.base / "seed", cache / "Lasso")
        first = cache / "Lasso"
        with patch.dict(os.environ, SAFEVOTE_KIT_VEIL_PACKAGES=str(cache)):
            (first / "source").write_text("changed")
            with self.assertRaisesRegex(ValueError, "Dirty checkout"):
                kit_veil.acquire(self.source, self.work)
            (self.work / "veil").rmdir()
            commit(first)
            with self.assertRaisesRegex(ValueError, "Wrong revision"):
                kit_veil.acquire(self.source, self.work)

    def test_corruption_and_substitution(self):
        first = self.files / "Lasso.pack"
        raw = first.read_bytes()
        for data in (raw[:-1], raw + b"extra", (self.files / "veil.pack").read_bytes()):
            first.write_bytes(data)
            with self.assertRaises(ValueError):
                kit_veil.prepare(self.source, self.kit, self.work)
            self.assertFalse((self.work / "veil").exists())
        first.unlink()
        with self.assertRaisesRegex(ValueError, "inventory"):
            kit_veil.verify(self.source, self.kit)
        first.symlink_to(self.saved / "veil/Lasso.pack")
        with self.assertRaisesRegex(ValueError, "inventory"):
            kit_veil.verify(self.source, self.kit)

    def test_missing_or_substituted_workspace(self):
        blob, = (self.kit / "npm").iterdir()
        blob.write_bytes(b"substitute")
        with self.assertRaisesRegex(ValueError, "SHA-512"):
            kit_veil.prepare(self.source, self.kit, self.work)
        blob.unlink()
        with self.assertRaisesRegex(ValueError, "Missing locked Quint"):
            kit_veil.prepare(self.source, self.kit, self.work)
        root = self.work / "root"
        (root / "scripts").mkdir(parents=True)
        for library, reason in [([], "Missing Quint library"),
                                ([("dist/src/lean/Quint.lean", None)], "Invalid Quint source")]:
            quint(root, self.kit, json.loads(self.pins.read_bytes()), library)
            with self.assertRaisesRegex(ValueError, reason):
                kit_veil.prepare(root, self.kit, self.work)
        self.assertFalse((self.work / "veil").exists())

    def test_unsafe_pin_name_or_revision(self):
        root = self.work / "root"
        pins = root / "scripts/kit_veil.json"
        pins.parent.mkdir(parents=True)
        for name, revision in (("../outside", "0" * 40), ("lasso", "0" * 40), ("Other", "main")):
            data = json.loads(self.pins.read_bytes())
            source = data["sources"].pop("Qq")
            data["sources"][name] = {**source, "commit": revision}
            pins.write_text(json.dumps(data))
            with self.assertRaisesRegex(ValueError, "Veil source"):
                kit_veil.verify(root, self.kit)

    def test_directory_link_only_for_veil(self):
        with self.assertRaisesRegex(ValueError, "External symlink"):
            kit_wasm.checkout_git(self.files, kit_veil._sources(self.source)["veil"],
                                   self.work / "plain")

    def test_exact_inventory(self):
        extra = self.files / "extra"
        extra.touch()
        with self.assertRaisesRegex(ValueError, "inventory"):
            kit_veil.verify(self.source, self.kit)
        extra.unlink()
        (self.files / "inventory.json").write_bytes(b"{}")
        with self.assertRaisesRegex(ValueError, "inventory"):
            kit_veil.verify(self.source, self.kit)


if __name__ == "__main__":
    unittest.main()
