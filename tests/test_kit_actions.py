"""Acquire and restore disposable, Git-pinned Actions without a network connection."""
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

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import kit_actions


def upstream(base: Path, cache: Path, name: str) -> dict:
    """Archive a temporary upstream Git tree and return the corresponding source pin."""
    repo = base / name
    repo.mkdir()

    def git(*args, data=None):
        return subprocess.check_output(["git", "-C", str(repo), "-c", "core.fileMode=true",
                                        "-c", "core.autocrlf=false", *args], input=data)

    git("init", "-q", "--object-format=sha1")
    (repo / "LICENSE").write_text("Synthetic test fixture\n")
    (repo / "package.json").write_text(json.dumps({"name": name, "version": "0.1.0"}))
    (repo / "dist").mkdir()
    (repo / "dist/main.js").write_text("process.exitCode = 0;\n")
    (repo / "dist/main.js").chmod(0o755)
    subpaths = ("restore", "save") if name == "cache" else ("",)
    for subpath in subpaths:
        folder = repo / subpath
        folder.mkdir(exist_ok=True)
        main = "../dist/main.js" if subpath else "dist/main.js"
        (folder / "action.yml").write_text(f"name: Fixture\nruns:\n  using: node24\n  main: {main}\n")
    git("add", ".")
    tree = git("write-tree").decode().strip()
    # The public pin binds the literal signed commit object. This fixture
    # exercises object identity; its signature marker is synthetic.
    identity = "Kit fixture <fixture@example.org> 1700000000 +0000"
    commit = (f"tree {tree}\nauthor {identity}\ncommitter {identity}\n"
              "gpgsig -----BEGIN PGP SIGNATURE-----\n fixture\n"
              " -----END PGP SIGNATURE-----\n\nFixture\n")
    revision = git("hash-object", "-t", "commit", "-w", "--stdin",
                   data=commit.encode()).decode().strip()
    archive = git("archive", "--format=tar.gz", f"--prefix={name}-{revision}/", revision)
    (cache / f"{name}-{revision}.tar.gz").write_bytes(archive)
    shutil.rmtree(repo)
    return {"revision": revision, "tree": tree, "sha256": hashlib.sha256(archive).hexdigest(),
            "signedCommit": commit}


class ActionKitTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.source = self.root / "source"
        self.cache = self.root / "archives"
        self.kit = self.root / "kit"
        self.dest = self.root / "restored"
        self.workflow = self.source / ".github/workflows/build.yml"
        self.pin_file = self.source / "scripts/kit_actions.json"
        for directory in (self.workflow.parent, self.pin_file.parent, self.cache, self.kit):
            directory.mkdir(parents=True)
        self.pins = {name: upstream(self.root, self.cache, name) for name in ("checkout", "cache")}
        self.pin_file.write_text(json.dumps(self.pins))
        self.workflow.write_text(
            "name: Build\non: workflow_dispatch\njobs:\n  build:\n    runs-on: ubuntu-latest\n"
            "    steps:\n"
            f"      - uses: actions/checkout@{self.revision('checkout')}\n"
            f"      - uses: actions/cache/restore@{self.revision('cache')}\n"
        )
        self.inputs = self.kit / "ci-actions"
        for guard in (patch.dict(os.environ, SAFEVOTE_KIT_ACTIONS=str(self.cache)),
                      patch("subprocess.Popen", side_effect=AssertionError("external command")),
                      patch("socket.create_connection", side_effect=AssertionError("network")),
                      patch("socket.getaddrinfo", side_effect=AssertionError("network"))):
            guard.start()
            self.addCleanup(guard.stop)

    def revision(self, name):
        return self.pins[name]["revision"]

    def test_offline_round_trip(self):
        kit_actions.acquire(self.source, self.kit)
        shutil.rmtree(self.cache)
        kit_actions.verify(self.source, self.kit)
        self.assertEqual(kit_actions.prepare(self.source, self.kit, self.dest), self.dest)
        kit_actions.verify_tree(self.source, self.kit, self.dest)
        for name in self.pins:
            script = self.dest / "actions" / name / self.revision(name) / "dist/main.js"
            self.assertEqual(script.read_bytes(), b"process.exitCode = 0;\n")
            self.assertEqual(script.stat().st_mode & 0o777, 0o755)

    def test_acquire_refuses_missing_or_substituted_second_archive_before_output(self):
        path = self.cache / f"cache-{self.revision('cache')}.tar.gz"
        path.unlink()
        # The checkout archive is independently valid for its own repository.
        substitute = self.cache / f"checkout-{self.revision('checkout')}.tar.gz"
        for kind in ("missing", "substituted"):
            with self.subTest(kind=kind):
                if kind == "substituted":
                    shutil.copyfile(substitute, path)
                with self.assertRaises((ValueError, FileNotFoundError)):
                    kit_actions.acquire(self.source, self.kit)
                self.assertEqual(list(self.kit.iterdir()), [])

    def test_existing_kit_and_installation_are_preserved(self):
        kit_actions.acquire(self.source, self.kit)
        kit_actions.prepare(self.source, self.kit, self.dest)
        with self.assertRaises((FileExistsError, ValueError)):
            kit_actions.acquire(self.source, self.kit)
        with self.assertRaises((FileExistsError, ValueError)):
            kit_actions.prepare(self.source, self.kit, self.dest)
        kit_actions.verify(self.source, self.kit)
        kit_actions.verify_tree(self.source, self.kit, self.dest)

    def test_prepare_revalidates_archive_and_index_before_install(self):
        kit_actions.acquire(self.source, self.kit)
        archive = self.inputs / f"checkout-{self.revision('checkout')}.tar.gz"
        index = self.inputs / "index.json"
        for kind, path in (("archive", archive), ("index", index)):
            with self.subTest(kind=kind):
                original = path.read_bytes()
                if kind == "archive":
                    path.write_bytes(original + b"x")
                else:
                    value = json.loads(original)
                    value["unexpected"] = []
                    path.write_text(json.dumps(value))
                with self.assertRaises(ValueError):
                    kit_actions.verify(self.source, self.kit)
                with self.assertRaises(ValueError):
                    kit_actions.prepare(self.source, self.kit, self.dest)
                self.assertFalse(self.dest.exists())
                path.write_bytes(original)

    def test_changed_workflow_subpath(self):
        kit_actions.acquire(self.source, self.kit)
        # Both subactions are in this exact Git tree. Only restore was requested.
        self.workflow.write_text(self.workflow.read_text().replace("cache/restore@", "cache/save@"))
        with self.assertRaises(ValueError):
            kit_actions.verify(self.source, self.kit)
        with self.assertRaises(ValueError):
            kit_actions.prepare(self.source, self.kit, self.dest)
        self.assertFalse(self.dest.exists())

    def test_changed_source_commit(self):
        kit_actions.acquire(self.source, self.kit)
        self.pins["cache"]["signedCommit"] += "altered\n"
        self.pin_file.write_text(json.dumps(self.pins))
        with self.assertRaises(ValueError):
            kit_actions.verify(self.source, self.kit)

    def test_modified_installed_tree(self):
        kit_actions.acquire(self.source, self.kit)
        kit_actions.prepare(self.source, self.kit, self.dest)
        tree = self.dest / "actions/checkout" / self.revision("checkout")
        script = tree / "dist/main.js"
        original = script.read_bytes()
        for kind in ("bytes", "mode", "extra"):
            with self.subTest(kind=kind):
                if kind == "bytes":
                    script.write_bytes(original.replace(b"0", b"1"))
                elif kind == "mode":
                    script.chmod(0o644)
                else:
                    (tree / "extra").touch()
                with self.assertRaises(ValueError):
                    kit_actions.verify_tree(self.source, self.kit, self.dest)
                script.write_bytes(original)
                script.chmod(0o755)
                (tree / "extra").unlink(missing_ok=True)
        kit_actions.verify_tree(self.source, self.kit, self.dest)


if __name__ == "__main__":
    unittest.main()
