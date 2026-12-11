"""Exercise kit acquisition and a real npm ci without contacting a registry."""

import base64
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

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import kit_npm


INNER = "node_modules/inner/package.json"
BUNDLED = (INNER, b'{"name":"inner","version":"2.0.0","license":"ISC"}')


def tarball(name, *, version="1.0.0", directory="package", extra=(), metadata=None):
    data = json.dumps({"name": name, "version": version, "license": "MIT", **(metadata or {})}).encode()
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode="w:gz") as archive:
        for path, content in [("package.json", data), *extra]:
            info = tarfile.TarInfo(f"{directory}/{path}")
            if content is None:
                info.type = tarfile.SYMTYPE
                info.linkname = "package.json"
                archive.addfile(info)
            else:
                info.size = len(content)
                archive.addfile(info, io.BytesIO(content))
    return stream.getvalue()


def locked(name, data):
    return {
        "version": "1.0.0", "license": "MIT",
        "resolved": f"https://registry.npmjs.org/{name}/-/{name}-1.0.0.tgz",
        "integrity": "sha512-" + base64.b64encode(hashlib.sha512(data).digest()).decode(),
    }


class NpmKit(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        base = Path(temp.name)
        self.root, self.kit, self.work = base / "root", base / "kit", base / "work"
        cache = base / "original-cache"
        env = patch.dict(os.environ, npm_config_cache=str(cache))
        env.start()
        self.addCleanup(env.stop)
        first = tarball("fixture")
        self.optional = tarball("other", directory="other v1", extra=[BUNDLED])
        digest = hashlib.sha512(first).hexdigest()
        local = cache / "_cacache/content-v2/sha512" / digest[:2] / digest[2:4] / digest[4:]
        local.parent.mkdir(parents=True)
        local.write_bytes(first)
        self.blob = self.kit / "npm" / (digest + ".tgz")
        self.inventory = self.kit / "npm/inventory.json"
        package = {"name": "demo", "version": "1.0.0", "dependencies": {"fixture": "1.0.0"}}
        for tree in kit_npm.TREES:
            directory = self.root / tree
            directory.mkdir(parents=True, exist_ok=True)
            packages = {"": package, "node_modules/fixture": locked("fixture", first)}
            if tree == "ui/storybook":
                packages["node_modules/@fixture/old"] = {**locked("fixture", first), "name": "fixture"}
                packages["node_modules/other"] = {
                    **locked("other", self.optional), "optional": True, "os": ["aix"],
                }
                packages["node_modules/other/node_modules/inner"] = {
                    "inBundle": True, "version": "2.0.0", "license": "ISC",
                }
            (directory / "package.json").write_text(json.dumps(package))
            (directory / "package-lock.json").write_text(json.dumps({
                **package, "lockfileVersion": 3, "requires": True, "packages": packages,
            }))

    def collect(self):
        with patch.object(subprocess, "run") as fetch:
            fetch.return_value.stdout = self.optional
            kit_npm.acquire(self.root, self.kit)
            fetch.assert_called_once()
            cmd = fetch.call_args.args[0]
            self.assertEqual(cmd[0], "curl")
            self.assertEqual(cmd[-1], locked("other", self.optional)["resolved"])

    def test_offline_install(self):
        self.collect()
        entries = json.loads(self.inventory.read_bytes())["packages"]
        self.assertEqual({p["tree"] for p in entries}, set(kit_npm.TREES))
        self.assertEqual(len(list(self.inventory.parent.glob("*.tgz"))), 2)
        alias = next(p for p in entries if p["path"] == "node_modules/@fixture/old")
        self.assertEqual(alias["name"], "fixture")
        inner = next(p for p in entries if p["name"] == "inner")
        self.assertEqual(inner["source"], "node_modules/other")
        self.assertEqual(inner["license"], "ISC")
        shutil.rmtree(os.environ["npm_config_cache"])
        with patch.object(subprocess, "run", side_effect=AssertionError("unexpected fetch")):
            kit_npm.verify(self.root, self.kit)
            overrides = kit_npm.prepare(self.root, self.kit, self.work)
        self.assertEqual(overrides["npm_config_offline"], "true")
        self.assertEqual(Path(overrides["npm_config_cache"]).parent, self.work.resolve())
        for name in ("package.json", "package-lock.json"):
            shutil.copy(self.root / name, self.work / name)
        subprocess.run(["npm", "ci"], cwd=self.work, env={**os.environ, **overrides},
                       check=True, timeout=30, stdout=subprocess.PIPE)
        self.assertTrue((self.work / "node_modules/fixture/package.json").is_file())

    def test_pinned_tarball_must_contain_the_locked_packages(self):
        # Each replacement has a valid, matching SHA-512 in the lockfile.
        path = self.root / "ui/storybook/package-lock.json"
        lock = json.loads(path.read_bytes())
        for i, (error, blob) in enumerate([
            ("Wrong npm identity", tarball("other-name", extra=[BUNDLED])),
            ("Wrong npm identity", tarball("other", version="2.0.0", extra=[BUNDLED])),
            ("Missing npm manifest", tarball("other")),
            ("Invalid npm manifest", tarball("other", extra=[BUNDLED, BUNDLED])),
            ("Ambiguous npm archive path", tarball("other", extra=[BUNDLED, ("./package.json", b"{}")])),
            ("Invalid npm manifest", tarball("other", extra=[(INNER, None)])),
            ("Invalid npm manifest", tarball("other", extra=[(INNER, b" " * (1024**2 + 1))])),
            ("Invalid npm JSON", tarball("other", extra=[(INNER, b'{"name":"a","name":"b"}')])),
            ("Invalid npm archive", b"not an npm tarball"),
        ]):
            with self.subTest(index=i), patch.object(subprocess, "run") as fetch:
                fetch.return_value.stdout = blob
                lock["packages"]["node_modules/other"].update(locked("other", blob))
                path.write_text(json.dumps(lock))
                target = self.kit / str(i)
                with self.assertRaisesRegex(ValueError, error):
                    kit_npm.acquire(self.root, target)
                self.assertFalse((target / "npm/inventory.json").exists())

    def test_archive_dependency_graph(self):
        # Normal children may be nested; peers resolve beside the consumer.
        path = self.root / "ui/storybook/package-lock.json"
        lock = json.loads(path.read_bytes())
        packages = lock["packages"]
        parent = "node_modules/other"
        child = parent + "/node_modules/inner"
        fixture = "node_modules/fixture"
        requirements = {"dependencies": {"inner": "^2"},
                        "peerDependencies": {"fixture": "^1", "@demo/missing": "*"},
                        "peerDependenciesMeta": {"@demo/missing": {"optional": True}}}
        self.optional = tarball("other", extra=[BUNDLED], metadata=requirements)
        packages[parent].update(locked("other", self.optional), **requirements)
        packages[parent + "/node_modules/fixture"] = packages[fixture]
        path.write_text(json.dumps(lock))
        self.collect()
        kit_npm.verify(self.root, self.kit)
        inventory = json.loads(self.inventory.read_bytes())
        edges = next(row["dependencies"] for row in inventory["packages"] if row["path"] == parent)
        self.assertEqual(edges, [
            {"group": "dependencies", "name": "inner", "requested": "^2", "target": child},
            {"group": "peerDependencies", "name": "@demo/missing", "requested": "*", "target": None,
             "optionalPeer": True},
            {"group": "peerDependencies", "name": "fixture", "requested": "^1", "target": fixture},
        ])
        self.assertEqual(inventory["roots"]["ui/storybook"], [
            {"group": "dependencies", "name": "fixture", "requested": "1.0.0", "target": fixture}])
        # Removing an edge changes the exact inventory covered by approval.
        edges.pop(0)
        self.inventory.write_text(json.dumps(inventory, sort_keys=True, indent=2) + "\n")
        with self.assertRaisesRegex(ValueError, "inventory differs"):
            kit_npm.verify(self.root, self.kit)

        # Even an inventory regenerated from a reduced lock cannot remove an
        # upstream declaration or change its license. The archive still speaks.
        with patch("subprocess.run", side_effect=AssertionError("unexpected fetch")):
            locked_child = packages.pop(child)
            path.write_text(json.dumps(lock))
            with self.assertRaisesRegex(ValueError, "Missing npm target.*inner"):
                kit_npm.verify(self.root, self.kit)
            del packages[parent]["dependencies"]
            path.write_text(json.dumps(lock))
            self.inventory.write_bytes(kit_npm._inventory(self.root)[0])
            with self.assertRaisesRegex(ValueError, "Wrong npm dependency declarations"):
                kit_npm.prepare(self.root, self.kit, self.work)
            packages[child] = {**locked_child, "license": "MIT"}
            packages[parent]["dependencies"] = {"inner": "^2"}
            path.write_text(json.dumps(lock))
            self.inventory.write_bytes(kit_npm._inventory(self.root)[0])
            with self.assertRaisesRegex(ValueError, "Wrong npm license.*inner"):
                kit_npm.verify(self.root, self.kit)

    def test_bundled_version_rechecked_offline(self):
        self.collect()
        path = self.root / "ui/storybook/package-lock.json"
        lock = json.loads(path.read_bytes())
        lock["packages"]["node_modules/other/node_modules/inner"]["version"] = "2.0.1"
        path.write_text(json.dumps(lock))
        # The inventory agrees with the modified lock. Only the tarball disagrees.
        self.inventory.write_bytes(kit_npm._inventory(self.root)[0])
        with patch.object(subprocess, "run", side_effect=AssertionError("unexpected fetch")):
            with self.assertRaisesRegex(ValueError, "Wrong npm identity.*inner"):
                kit_npm.verify(self.root, self.kit)
            with self.assertRaisesRegex(ValueError, "Wrong npm identity.*inner"):
                kit_npm.prepare(self.root, self.kit, self.work)
        digest = hashlib.sha512(self.optional).hexdigest()
        self.assertFalse(kit_npm._content(self.work / "npm-cache", digest).exists())

    def test_one_blob_cannot_have_two_identities(self):
        path = self.root / "ui/storybook/package-lock.json"
        lock = json.loads(path.read_bytes())
        lock["packages"]["node_modules/@fixture/old"]["name"] = "alias"
        path.write_text(json.dumps(lock))
        with patch.object(subprocess, "run", side_effect=AssertionError("unexpected fetch")):
            with self.assertRaisesRegex(ValueError, "Conflicting npm identities"):
                kit_npm.acquire(self.root, self.kit)

    def test_project_coverage(self):
        self.collect()
        for generated in ("node_modules/example", "ui/storybook/node_modules/pkg", "build/web",
                          ".lake/packages/example", "ui/kotlin/build", ".claude/worktrees/old"):
            directory = self.root / generated
            directory.mkdir(parents=True)
            (directory / "package-lock.json").touch()
        kit_npm.verify(self.root, self.kit)
        extra = self.root / "ui/new"
        extra.mkdir()
        for path in (extra / "package-lock.json", extra / "package.json",
                     self.root / "deploy/npm-shrinkwrap.json"):
            with self.subTest(path=path):
                path.write_text("{}")
                with self.assertRaisesRegex(ValueError, "npm project"):
                    kit_npm.verify(self.root, self.kit)
                path.unlink()
        (self.root / "tests/package-lock.json").unlink()
        with self.assertRaisesRegex(ValueError, "npm project"):
            kit_npm.verify(self.root, self.kit)

    def test_veil_workspace_checked_against_pinned_tarball(self):
        name = "@informalsystems/quint"
        path = self.root / "specs/package-lock.json"
        lock = json.loads(path.read_bytes())
        package = lock["packages"][""]
        package["devDependencies"] = {name: "0.35.0"}
        (path.parent / "package.json").write_text(json.dumps(package))
        source = {"name": "veil", "type": "git", "url": "https://github.com/verse-lab/veil",
                  "rev": "a" * 40}
        files = {"dist/src/lean/lean-toolchain": b"leanprover/lean4:v4.35.0\n",
                 "dist/src/lean/lakefile.lean": b"import Lake\n",
                 "dist/src/lean/lake-manifest.json": json.dumps({"packages": [source]}).encode()}
        pins = {"quint": "0.35.0", "lean": "leanprover/lean4:v4.35.0",
                "sources": {"veil": {"url": source["url"], "commit": source["rev"]}},
                "sha256": {k: hashlib.sha256(v).hexdigest() for k, v in files.items()}}
        review = self.root / "scripts/kit_veil.json"
        review.parent.mkdir()
        review.write_text(json.dumps(pins))

        def publish(extra):
            data = tarball(name, version="0.35.0", extra=extra)
            lock["packages"]["node_modules/" + name] = {
                **locked(name, data), "version": "0.35.0",
                "resolved": "https://registry.npmjs.org/@informalsystems/quint/-/quint-0.35.0.tgz",
            }
            path.write_text(json.dumps(lock))
            cache = kit_npm._content(Path(os.environ["npm_config_cache"]), hashlib.sha512(data).hexdigest())
            cache.parent.mkdir(parents=True, exist_ok=True)
            cache.write_bytes(data)

        publish(files.items())
        self.collect()
        self.assertEqual(json.loads(self.inventory.read_bytes())["veil"], pins)
        kit_npm.verify(self.root, self.kit)
        current = self.inventory.read_bytes()
        legacy = json.loads(current)
        del legacy["veil"]
        self.inventory.write_text(json.dumps(legacy, sort_keys=True, indent=2) + "\n")
        with self.assertRaisesRegex(ValueError, "inventory differs"):
            kit_npm.verify(self.root, self.kit)
        review.unlink()
        with self.assertRaisesRegex(ValueError, "older kits"):
            kit_npm.verify(self.root, self.kit)
        self.inventory.write_bytes(current)
        copy = review.with_suffix(".copy")
        copy.write_text(json.dumps(pins))
        review.symlink_to(copy.name)
        with self.assertRaisesRegex(ValueError, "Expected regular"):
            kit_npm.verify(self.root, self.kit)
        review.unlink()
        # Even a recomputed inventory cannot substitute a different source
        # revision for the actual Lake manifest inside the locked tarball.
        pins["sources"]["veil"]["commit"] = "b" * 40
        review.write_text(json.dumps(pins))
        self.inventory.write_bytes(kit_npm._inventory(self.root)[0])
        with patch("subprocess.run", side_effect=AssertionError("unexpected fetch")):
            with self.assertRaisesRegex(ValueError, "Veil workspace differs"):
                kit_npm.verify(self.root, self.kit)
            with self.assertRaisesRegex(ValueError, "Veil workspace differs"):
                kit_npm.prepare(self.root, self.kit, self.work)
        pins["sources"]["veil"]["commit"] = source["rev"]
        review.write_text(json.dumps(pins))
        # Each bad tarball has a matching lockfile digest and package identity.
        lean, lake, manifest = files
        for i, (reason, extra) in enumerate([
            ("Missing Veil", [(lean, files[lean]), (lake, files[lake])]),
            ("Invalid npm manifest", [*files.items(), (lean, files[lean])]),
            ("Invalid npm manifest", {**files, lake: None}.items()),
            ("Veil workspace differs", {**files, lean: b"leanprover/lean4:v4.36.0\n"}.items()),
            ("Veil workspace differs", {**files, lake: b"changed"}.items()),
            ("Veil dependency", {**files, manifest: files[manifest].replace(b"a" * 40, b"main")}.items()),
        ]):
            publish(extra)
            target = self.kit / str(i)
            with self.subTest(index=i), patch("subprocess.run") as fetch:
                fetch.return_value.stdout = self.optional
                with self.assertRaisesRegex(ValueError, reason):
                    kit_npm.acquire(self.root, target)
                self.assertFalse((target / "npm/inventory.json").exists())

    def test_repository_direct_pins(self):
        # Exercise all seven actual manifests, including scoped build tools.
        # Never enumerate a developer's generated trees or read a registry.
        (self.root / "scripts").mkdir()
        shutil.copyfile(ROOT / "scripts/kit_veil.json", self.root / "scripts/kit_veil.json")
        for tree in kit_npm.TREES:
            for name in ("package.json", "package-lock.json"):
                shutil.copyfile(ROOT / tree / name, self.root / tree / name)
        with patch.object(subprocess, "run", side_effect=AssertionError("unexpected fetch")):
            inventory, _ = kit_npm._inventory(self.root)
        data = json.loads(inventory)
        self.assertEqual(set(data["lockSha256"]), set(kit_npm.TREES))
        for tree, roots in data["roots"].items():
            nodes = {row["path"]: row["dependencies"] for row in data["packages"] if row["tree"] == tree}
            pending = [edge["target"] for edge in roots if edge["target"] is not None]
            reached = set()
            while pending:
                target = pending.pop()
                if target not in reached:
                    reached.add(target)
                    pending.extend(edge["target"] for edge in nodes[target] if edge["target"] is not None)
            self.assertEqual(reached, nodes.keys(), tree)
        self.assertEqual(data["veil"]["lean"], "leanprover/lean4:v4.35.0")
        self.assertEqual(len(data["veil"]["sources"]), 12)

    def test_manifest_drift_before_acquisition_and_offline_use(self):
        self.collect()
        path = self.root / "ui/storybook/package.json"
        original = json.loads(path.read_bytes())
        with patch.object(subprocess, "run", side_effect=AssertionError("unexpected fetch")):
            for group in ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies"):
                with self.subTest(group=group):
                    path.write_text(json.dumps({**original, group: {"fixture": "2.0.0"}}))
                    for check in (kit_npm.acquire, kit_npm.verify):
                        with self.assertRaisesRegex(ValueError, group + r".*fixture.*ui/storybook/package.json"):
                            check(self.root, self.kit)
            with self.assertRaisesRegex(ValueError, "peerDependencies"):
                kit_npm.prepare(self.root, self.kit, self.work)
        self.assertFalse((self.work / "npm-cache/_cacache").exists())

    def test_root_and_top_level_resolution_required(self):
        path = self.root / "remote/organizer/package-lock.json"
        original = json.loads(path.read_bytes())
        packages = original["packages"]
        pinned = packages["node_modules/fixture"]
        for label, entries in (
            ("no root", {"node_modules/fixture": pinned}),
            ("undeclared", {**packages, "": {}}),
            ("nested only", {"": packages[""], "node_modules/x/node_modules/fixture": pinned}),
            ("changed version", {**packages, "node_modules/fixture": {**pinned, "version": "2.0.0"}}),
            ("other package", {**packages, "node_modules/fixture": {**pinned, "name": "other"}}),
        ):
            with self.subTest(label=label):
                path.write_text(json.dumps({**original, "packages": entries}))
                with patch.object(subprocess, "run", side_effect=AssertionError("unexpected fetch")):
                    with self.assertRaisesRegex(ValueError, "remote/organizer"):
                        kit_npm.acquire(self.root, self.kit)
                self.assertFalse(self.inventory.parent.exists())

    def test_matching_non_pins_are_not_resolutions(self):
        # An identical range in all three places is still not a version.
        for name in ("package.json", "package-lock.json"):
            path = self.root / "tests" / name
            path.write_bytes(path.read_bytes().replace(b'"1.0.0"', b'"^1.0.0"'))
        with patch.object(subprocess, "run", side_effect=AssertionError("unexpected fetch")):
            with self.assertRaisesRegex(ValueError, "exact npm resolution.*fixture.*tests/package.json"):
                kit_npm.acquire(self.root, self.kit)

    def test_ambiguous_or_malformed_declarations(self):
        for name in ("package.json", "package-lock.json"):
            path = self.root / "specs" / name
            original = path.read_bytes()
            # Last-key-wins parsing would yield the original, matching pin.
            for malformed in (original.replace(b'"fixture": "1.0.0"',
                                              b'"fixture": "2.0.0", "fixture": "1.0.0"'),
                              b'{"dependencies": []}', b'[]', b'{'):
                with self.subTest(name=name, data=malformed):
                    path.write_bytes(malformed)
                    with self.assertRaisesRegex(ValueError, "specs"):
                        kit_npm.acquire(self.root, self.kit)
                    self.assertFalse(self.inventory.parent.exists())
            path.write_bytes(original)

    def test_missing_bundled_license(self):
        path = self.root / "ui/storybook/package-lock.json"
        lock = json.loads(path.read_bytes())
        del lock["packages"]["node_modules/other/node_modules/inner"]["license"]
        path.write_text(json.dumps(lock))
        with patch.object(subprocess, "run", side_effect=AssertionError("unexpected fetch")):
            with self.assertRaisesRegex(ValueError, "license.*inner"):
                kit_npm.acquire(self.root, self.kit)

    def test_incompatible_manifest_fails_offline_install(self):
        self.collect()
        overrides = kit_npm.prepare(self.root, self.kit, self.work)
        shutil.copy(self.root / "package-lock.json", self.work)
        manifest = json.loads((self.root / "package.json").read_bytes())
        # Make the incompatible version locally available. npm ci must reject
        # the lock mismatch itself, even when resolution needs no registry.
        version = self.work / "v2"
        version.mkdir()
        (version / "package.json").write_text(json.dumps({"name": "fixture", "version": "2.0.0"}))
        manifest["dependencies"]["fixture"] = "file:./v2"
        (self.work / "package.json").write_text(json.dumps(manifest))
        result = subprocess.run(["npm", "ci"], cwd=self.work, env={**os.environ, **overrides},
                                timeout=30, text=True, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("EUSAGE", result.stderr)
        self.assertIn("fixture@2.0.0", result.stderr)
        self.assertFalse((self.work / "node_modules/fixture").exists())

    def test_corrupt_or_extra_material(self):
        self.collect()
        with patch.object(subprocess, "run", side_effect=AssertionError("unexpected fetch")):
            for path in (self.inventory, self.blob):
                original = path.read_bytes()
                path.write_bytes(original + b"!")
                with self.assertRaises(ValueError):
                    kit_npm.verify(self.root, self.kit)
                path.write_bytes(original)
            extra = self.inventory.parent / ".npmrc"
            extra.touch()
            with self.assertRaises(ValueError):
                kit_npm.verify(self.root, self.kit)
            extra.unlink()
            self.blob.unlink()
            with self.assertRaises(ValueError):
                kit_npm.prepare(self.root, self.kit, self.work)

    def test_changed_lock_or_linked_blob(self):
        self.collect()
        path = self.root / "deploy/package-lock.json"
        original = path.read_bytes()
        path.write_bytes(original.replace(b'"MIT"', b'"ISC"'))
        with self.assertRaisesRegex(ValueError, "Conflicting npm license"):
            kit_npm.verify(self.root, self.kit)
        path.write_bytes(original)
        outside = self.kit / "outside"
        self.blob.rename(outside)
        self.blob.symlink_to(outside)
        with self.assertRaisesRegex(ValueError, "regular"):
            kit_npm.verify(self.root, self.kit)

    def test_bad_download(self):
        with patch.object(subprocess, "run") as fetch:
            fetch.return_value.stdout = b"wrong package"
            with self.assertRaisesRegex(ValueError, "SHA-512"):
                kit_npm.acquire(self.root, self.kit)
        self.assertFalse(self.inventory.exists())

    def test_reject_unpinned_source_before_download(self):
        path = self.root / "package-lock.json"
        path.write_text(path.read_text().replace("https://", "http://"))
        with patch.object(subprocess, "run", side_effect=AssertionError("unexpected fetch")):
            with self.assertRaises(ValueError):
                kit_npm.acquire(self.root, self.kit)


if __name__ == "__main__":
    unittest.main()
