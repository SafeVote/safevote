"""Exercise both Git-pinned widget locks, with synthetic npm bytes and no network."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "scripts"), str(ROOT / "tests")]
import kit_npm
import kit_wasm
import kit_widgets
from test_kit_npm import locked, tarball


class WidgetKit(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        scratch = tempfile.TemporaryDirectory()
        cls.addClassCleanup(scratch.cleanup)
        base = Path(scratch.name).resolve()
        cls.source, cls.saved = base / "source", base / "kit"
        (cls.source / "scripts").mkdir(parents=True)
        (cls.saved / "veil").mkdir(parents=True)
        pins = json.loads((ROOT / "scripts/kit_veil.json").read_bytes())
        cls.cache = base / "inputs"
        cls.blobs = {name: tarball(name) for name in ("parent", "nested")}
        for data in cls.blobs.values():
            path = kit_npm._content(cls.cache, hashlib.sha512(data).hexdigest())
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        manifest = {"name": "widget", "version": "1.0.0", "dependencies": {"parent": "^1.0.0"},
                    "scripts": {"preinstall": "exit 81"}}
        parent = dict(locked("parent", cls.blobs["parent"]), dependencies={"nested": "~1.0.0"})
        packages = {"": manifest, "node_modules/parent": parent,
                    "node_modules/nested": locked("nested", cls.blobs["nested"])}
        for name in ("veil", "proofwidgets"):
            repo = base / name
            kit_wasm._init(repo)
            folder = repo / "widget"
            folder.mkdir()
            (folder / "package.json").write_text(json.dumps(manifest))
            (folder / "package-lock.json").write_text(json.dumps(
                {"name": "widget", "version": "1.0.0", "lockfileVersion": 3, "packages": packages}))
            (repo / "name").write_text(name)
            kit_wasm._git(repo, "add", "-A")
            kit_wasm._git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                          "commit", "-qm", "fixture")
            info = pins["sources"][name]
            info["commit"] = kit_wasm._git(repo, "rev-parse", "HEAD").decode().strip()
            kit_wasm.collect_git(info, cls.saved / "veil" / (name + ".pack"), repo)
        cls.project = folder
        (cls.source / "scripts/kit_veil.json").write_text(json.dumps(pins))
        with patch.dict(os.environ, npm_config_cache=str(cls.cache)), \
                patch("kit_widgets.subprocess.check_output", side_effect=AssertionError("network")):
            kit_widgets.acquire(cls.source, cls.saved)

    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.work = Path(scratch.name).resolve()
        self.kit = self.work / "kit"
        shutil.copytree(self.saved, self.kit)
        self.files = self.kit / "widgets"

    def test_real_offline_ci_from_shared_content(self):
        kit_widgets.verify(self.source, self.kit)
        inventory = json.loads((self.files / "inventory.json").read_bytes())
        self.assertEqual(set(inventory["locks"]), {"veil", "proofwidgets"})
        self.assertEqual(len(inventory["packages"]), 4)
        self.assertEqual(len(list(self.files.glob("*.tgz"))), 2)
        # The ordinary SafeVote npm cache can already contain a shared package.
        data = self.blobs["parent"]
        path = kit_npm._content(self.work / "npm-cache", hashlib.sha512(data).hexdigest())
        path.parent.mkdir(parents=True)
        path.write_bytes(data)
        env = kit_widgets.prepare(self.source, self.kit, self.work)
        project = self.work / "widget"
        shutil.copytree(self.project, project)
        subprocess.run(["npm", "ci", "--offline", "--ignore-scripts"], cwd=project, check=True,
                       env={"PATH": os.environ["PATH"], "HOME": str(self.work), **env})
        for name in self.blobs:
            self.assertTrue((project / "node_modules" / name / "package.json").is_file())

    def test_opt_in_and_complete_pair(self):
        self.files.rename(self.work / "removed")
        with self.assertRaisesRegex(ValueError, "inventory"):
            kit_widgets.verify(self.source, self.kit)
        shutil.rmtree(self.kit / "veil")
        self.assertEqual(kit_widgets.prepare(self.source, self.kit, self.work), {})
        kit_widgets.acquire(self.source, self.kit)
        self.assertFalse(self.files.exists())
        self.files.mkdir()
        with self.assertRaisesRegex(ValueError, "Veil sources"):
            kit_widgets.verify(self.source, self.kit)

    def test_inventory_and_transitive_integrity(self):
        data = self.blobs["nested"]
        path = self.files / (hashlib.sha512(data).hexdigest() + ".tgz")
        path.write_bytes(self.blobs["parent"])
        with self.assertRaisesRegex(ValueError, "SHA-512"):
            kit_widgets.verify(self.source, self.kit)
        path.unlink()
        path.symlink_to(kit_npm._content(self.cache, hashlib.sha512(data).hexdigest()))
        with self.assertRaisesRegex(ValueError, "inventory"):
            kit_widgets.verify(self.source, self.kit)
        path.unlink()
        path.write_bytes(data)
        (self.files / "inventory.json").write_bytes(b"{}")
        with self.assertRaisesRegex(ValueError, "inventory"):
            kit_widgets.verify(self.source, self.kit)

    def test_substituted_source_pack(self):
        tree = self.kit / "veil"
        shutil.copyfile(tree / "veil.pack", tree / "proofwidgets.pack")
        with self.assertRaises(ValueError):
            kit_widgets.verify(self.source, self.kit)

    def test_rollup_exception_only_for_exact_archive_and_equal_files(self):
        archive = kit_npm._Archive("https://registry.npmjs.org/toy/-/toy-1.0.0.tgz",
                                   {"package.json": ("toy", "1.0.0")})
        for content in (b"same", b"other"):
            raw = tarball("toy", extra=[("./dist/cjs/index.js", b"same"), ("dist/cjs/index.js", content)])
            digest = hashlib.sha512(raw).hexdigest()
            with self.assertRaisesRegex(ValueError, "Ambiguous"):
                kit_widgets._check(raw, digest, archive)
            with patch.dict(kit_widgets._EXCEPTIONS, {hashlib.sha256(raw).hexdigest(): kit_widgets._DOT}):
                if content == b"same":
                    kit_widgets._check(raw, digest, archive)
                else:
                    with self.assertRaisesRegex(ValueError, "identical"):
                        kit_widgets._check(raw, digest, archive)


if __name__ == "__main__":
    unittest.main()
