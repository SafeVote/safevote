"""Check the release manifest separately from the Node build that writes it."""
from contextlib import ExitStack, redirect_stdout
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import kit_build
import kit_inventory
import kit_manifest
import kit_verifier


def encode(report):
    return (json.dumps(report, indent=2) + "\n").encode()


def fixture(root: Path, kit: Path, built: Path, commit: str,
            system: str = "Linux", arch: str = "x86_64") -> bytes:
    """Small offline fixture also used by the signature tests."""
    for directory in (root, kit / "toolchain", kit / "wasm", built):
        directory.mkdir(parents=True, exist_ok=True)
    (kit / "inventory.json").write_bytes(encode(dict(platform=system, arch=arch, commit=commit)))
    revision = "1" * 40
    (kit / "wasm/inventory.json").write_bytes(encode({"sources": {"lean4": {"commit": revision}}}))
    (root / ".node-version").write_text("24.24.0\n")
    (root / "lean-toolchain").write_text("leanprover/lean4:v4.36.0\n")
    packages = {"@tailwindcss/cli": "4.3.5", "esbuild": "0.28.2",
                "esbuild-plugin-solid": "0.6.0", "solid-js": "1.9.20"}
    lock = {"packages": {"node_modules/" + k: {"version": v} for k, v in packages.items()}}
    (root / "package-lock.json").write_bytes(encode(lock))
    target = system.lower() + "-" + ("x64" if arch == "x86_64" else "arm64")
    name = "node-v24.24.0-" + target
    with tarfile.open(kit / "toolchain" / (name + ".tar.gz"), "w:gz") as archive:
        data = encode({"version": "11.21.3"})
        info = tarfile.TarInfo(name + "/lib/node_modules/npm/package.json")
        info.size = len(data)
        archive.addfile(info, io.BytesIO(data))
    mac = system == "Darwin"
    cpu = "aarch64" if not mac and arch == "arm64" else arch
    triple = cpu + ("-apple-darwin24.6.0" if mac else "-unknown-linux-gnu")
    tools = {
        **packages, "node": "v24.24.0", "npm": "11.21.3",
        "lean": f"Lean (version 4.36.0, {triple}, commit {revision}, Release)",
        "lake": f"Lake version 5.0.0-src+{revision[:7]} (Lean version 4.36.0)",
        "lean clang": "clang version 23.1.1",
    }
    if mac:
        tools.update({"macos sdk": "27.0", "swift": "Apple Swift version 6.4"})
    files = {}
    for part, names in kit_manifest._files(mac).items():
        files[part] = {}
        for path in sorted(names):
            artifact = built / path
            artifact.parent.mkdir(parents=True, exist_ok=True)
            artifact.write_bytes(path.encode())
            files[part][path] = hashlib.sha256(path.encode()).hexdigest()
    for source, alias in kit_manifest.WEB_FONTS.items():
        path = root / "ui/web/fonts" / source
        path.parent.mkdir(parents=True, exist_ok=True)
        content = ("fixture:" + source).encode()
        path.write_bytes(content)
        for output in ("build/web/ui/web/fonts/" + source, "build/organizer-review/" + alias):
            (built / output).write_bytes(content)
            files["web"][output] = hashlib.sha256(content).hexdigest()
    return encode(dict(format="safevote-build-1", commit=commit, platform=target,
                       tools=dict(sorted(tools.items())), files=files))


def verifier_fixture(root: Path, kit: Path, built=None):
    """Small tracked inputs for tests that sign or review per-artifact provenance."""
    system, arch = kit_inventory._host()
    name = f"lean-4.36.0-{system.lower()}{'_aarch64' if arch == 'arm64' else ''}.tar.zst"
    (kit / "toolchain" / name).write_bytes(b"test toolchain")
    sha = hashlib.sha256(b"test toolchain").hexdigest()
    url = "https://github.com/leanprover/lean4/releases/download/v4.36.0/" + name
    for path in kit_verifier.RECIPE:
        file = root / path
        file.parent.mkdir(parents=True, exist_ok=True)
        if not file.exists():
            file.write_text("fixture\n")
    (root / "lean-toolchain.sha256").write_text(f"{sha}  {url}\n")
    (root / kit_verifier.MODULES).write_text("Main\nSafeVote.Checked\n")
    (root / "Main.lean").write_text("import SafeVote.Checked\n")
    (root / "SafeVote").mkdir(exist_ok=True)
    (root / "SafeVote/Checked.lean").write_text("-- signed module\n")
    if built is not None:
        (built / (kit_verifier.ARTIFACT + ".rsp")).write_text(
            '".lake/build/ir/Main.c.o.export"\n".lake/build/ir/SafeVote/Checked.c.o.export"\n"-lLean"\n')


class ReleaseManifestTests(unittest.TestCase):
    def setUp(self):
        where = tempfile.TemporaryDirectory()
        self.addCleanup(where.cleanup)
        base = Path(where.name)
        self.source, self.kit, self.built = base / "root", base / "kit", base / "source"
        self.commit = "a" * 64
        self.raw = fixture(self.source, self.kit, self.built, self.commit)

    def check(self, raw, built=None):
        kit_manifest.verify(self.source, self.kit, raw, self.commit, built)

    def test_fonts_and_notices_must_match_source_even_when_both_bundles_agree(self):
        for source, alias in kit_manifest.WEB_FONTS.items():
            copies = ("build/web/ui/web/fonts/" + source, "build/organizer-review/" + alias)
            for changed in ((copies[0],), (copies[1],), copies):
                with self.subTest(changed=changed):
                    report = json.loads(self.raw)
                    for output in changed:
                        report["files"]["web"][output] = hashlib.sha256(b"substitute").hexdigest()
                    with self.assertRaisesRegex(ValueError, "differs from the approved source"):
                        self.check(encode(report))

    def test_complete_profiles(self):
        for system in ("Linux", "Darwin"):
            for arch in ("arm64", "x86_64"):
                with self.subTest(system=system, arch=arch), tempfile.TemporaryDirectory() as temp:
                    folder = Path(temp)
                    root, kit, built = folder / "root", folder / "kit", folder / "source"
                    sha1 = "c" * 40
                    raw = fixture(root, kit, built, sha1, system, arch)
                    kit_manifest.verify(root, kit, raw, sha1)
                    kit_manifest.verify(root, kit, raw, sha1, built)
                    files = json.loads(raw)["files"]
                    self.assertEqual(len(files["web"]), 37)
                    for folder in ("web/licenses", "format2-voter"):
                        for notice in ("HACL-LICENSE", "KaRaMeL-NOTICE"):
                            self.assertIn(f"build/{folder}/{notice}", files["web"])
                    self.assertIn("build/web/remote/offline.html", files["web"])
                    self.assertIn("build/organizer-review/index.html", files["web"])
                    self.assertIn("build/format2-voter/index.html", files["web"])
                    self.assertIn("build/web/scripts/dev/index.html", files["web"])
                    self.assertEqual(set(files["verifier"]), {".lake/build/bin/safevote"})
                    ext = "dylib" if system == "Darwin" else "so"
                    self.assertEqual(set(files["native"]),
                                     {"build/libleanshared." + ext, "build/libsafevote." + ext})
                    self.assertEqual("desk" in files, system == "Darwin")
                    if system == "Darwin":
                        binary = "build/SafeVote Desk.app/Contents/MacOS/SafeVoteDesk"
                        (built / binary).write_bytes(b"changed")
                        with self.assertRaisesRegex(ValueError, "SHA-256"):
                            kit_manifest.verify(root, kit, raw, sha1, built)
                        del files["desk"][binary]
                        with self.assertRaises(ValueError):
                            kit_manifest.verify(root, kit, encode({**json.loads(raw), "files": files}), sha1)

    def test_native_inputs_captured_before_build(self):
        for system, suffix in (("Linux", "so"), ("Darwin", "dylib")):
            with self.subTest(system=system), patch("platform.system", return_value=system):
                base = self.built.parent / system
                root, kit, built = base / "root", base / "kit", base / "source"
                raw = fixture(root, kit, built, self.commit, system)
                lean = base / "prepared lean"
                name = f"libleanshared.{suffix}"
                runtime = lean / "lib/lean" / name
                runtime.parent.mkdir(parents=True)
                runtime.write_bytes((built / "build" / name).read_bytes())
                clang = lean / "bin/clang"
                clang.parent.mkdir()
                clang.write_text('#!/bin/sh\n[ "$1" = --version ] || exit 1\necho "clang version 23.1.1"\necho Target\n')
                clang.chmod(0o755)
                native = kit_build.native_inputs(lean)
                kit_manifest.verify(root, kit, raw, self.commit, built, native)
                wrong = raw.replace(b"clang version 23.1.1", b"clang version 23.1.2")
                with self.assertRaisesRegex(ValueError, "compiler version differs"):
                    kit_manifest.verify(root, kit, wrong, self.commit, built, native)

                # Even a matching replacement in the extracted tree, artifact
                # and manifest must fail against the pre-build snapshot.
                runtime.write_bytes(b"replacement")
                (built / "build" / name).write_bytes(runtime.read_bytes())
                report = json.loads(raw)
                report["files"]["native"]["build/" + name] = hashlib.sha256(b"replacement").hexdigest()
                with self.assertRaisesRegex(ValueError, "runtime SHA-256 differs"):
                    kit_manifest.verify(root, kit, encode(report), self.commit, built, native)
                runtime.unlink()
                runtime.symlink_to(built / "build" / name)
                with self.assertRaisesRegex(ValueError, "regular release artifact"):
                    kit_build.native_inputs(lean)

    def test_private_check_uses_retained_inputs_and_preserves_release(self):
        for system, arch, suffix, route in (("Linux", "x86_64", "so", "linux"),
                                            ("Darwin", "arm64", "dylib", "desktop")):
            with self.subTest(system=system):
                self.private_build(system, arch, suffix, route)
        for change, reason in (("manifest", "manifest changed"), ("default", "SHA-256 mismatch"),
                               ("private", "changed during checks"), ("runtime", "copy differs"),
                               ("notice", "copy differs"), ("substitute", "ordinary library"),
                               ("missing", "retained HACL"), ("wasm", "prepared Wasm inputs changed")):
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, reason):
                self.private_build("Linux", "x86_64", "so", "linux", change)

    def private_build(self, system, arch, suffix, route, change=None):
        # Use real manifest verification and on-disk files. Stand in only for
        # the toolchain, kit extraction and compiler/client processes.
        with ExitStack() as stack:
            enter = stack.enter_context
            root = Path(enter(tempfile.TemporaryDirectory()))
            kit, source = root / "kit", root / "source"
            raw = fixture(source, kit, source, self.commit, system, arch)
            build = source / "build"
            manifest = build / "manifest.json"
            manifest.write_bytes(raw)
            archive = kit / "wasm/hacl.tar.gz"
            archive.touch()
            pair = build / "native-hacl"
            lib, runtime = f"libsafevote.{suffix}", f"libleanshared.{suffix}"
            tools = kit_manifest.NativeInputs("clang version 23.1.1", kit_manifest.hash_file(build / runtime))
            enter(patch.dict(os.environ, {}, clear=True))
            enter(patch.object(os, "umask"))
            enter(patch.object(tempfile, "tempdir", None))
            enter(patch("platform.system", return_value=system))
            enter(patch("platform.machine", return_value=arch))
            enter(patch.object(kit_build, "check", return_value=(source, self.commit)))
            enter(patch.object(kit_build, "native_inputs", return_value=tools))
            enter(patch.object(kit_build.kit_actions, "prepare", return_value=root / "out/ci-actions"))
            enter(patch.object(kit_build.kit_actions, "verify_tree"))
            for component in (kit_build.kit_android, kit_build.kit_veil, kit_build.kit_veil_downloads,
                              kit_build.kit_widgets, kit_build.kit_npm):
                enter(patch.object(component, "prepare", return_value={}))
            enter(patch.object(kit_build.kit_toolchain, "prepare", return_value={"LAKE": "/kit/lake"}))

            def stage_wasm(source, kit, work):
                (work / "wasm").mkdir()
                return {} if change == "missing" else {"HACL": str(archive)}

            enter(patch.object(kit_build.kit_wasm, "prepare", side_effect=stage_wasm))
            for component in (kit_build.kit_source, kit_build.kit_inventory):
                enter(patch.object(component, "verify", return_value=self.commit))

            def simulate(command, *, cwd, check):
                self.assertEqual(cwd, source)
                self.assertTrue(check)
                if command[0] == "make":
                    return
                if command[0] == "./scripts/build-native.sh":
                    self.assertEqual(command[1:], ["--private-hacl"])
                    self.assertEqual(os.environ["HACL"], str(archive))
                    pair.mkdir()
                    (pair / lib).write_bytes((build / lib).read_bytes() if change == "substitute" else b"candidate")
                    (pair / runtime).write_bytes(b"wrong" if change == "runtime" else (build / runtime).read_bytes())
                    for name in ("HACL-LICENSE", "KaRaMeL-NOTICE"):
                        data = (build / "web/licenses" / name).read_bytes()
                        (pair / name).write_bytes(b"wrong" if change == "notice" else data)
                elif command[-1] == "tests/test_native_selection.py":
                    targets = {"default": build / lib, "manifest": manifest, "private": pair / lib,
                               "wasm": root / "out/wasm/extra.h"}
                    if change in targets:
                        targets[change].write_bytes(b"changed")
                else:
                    self.assertEqual(command[2:], [f"scripts/check-{route}-draft-routing.py", pair / lib])

            launch = enter(patch("subprocess.run", side_effect=simulate))
            enter(redirect_stdout(io.StringIO()))
            result, private = kit_build.build(kit, "0" * 64, root / "out", False, False, private_hacl=True)
            self.assertEqual(launch.call_count, 4)
            self.assertEqual(result.read_bytes(), raw)
            hashes, saved = private.hashes, private.encoded
            self.assertEqual(hashes[lib], hashlib.sha256(b"candidate").hexdigest())
            self.assertEqual(set(hashes), {lib, runtime, "HACL-LICENSE", "KaRaMeL-NOTICE"})
            expected = dict(format="safevote-private-hacl-1", commit=self.commit,
                            platform="linux-x64" if system == "Linux" else "darwin-arm64",
                            inventory_sha256="0" * 64, manifest_sha256=hashlib.sha256(raw).hexdigest(),
                            files={"build/native-hacl/" + name: hashlib.sha256((pair / name).read_bytes()).hexdigest()
                                   for name in (lib, runtime, "HACL-LICENSE", "KaRaMeL-NOTICE")})
            self.assertEqual(saved, (json.dumps(expected, sort_keys=True, indent=2) + "\n").encode())
            self.assertEqual((build / "private-manifest.json").read_bytes(), saved)

    def test_canonical_bytes(self):
        duplicate = self.raw.replace(b'{\n', b'{\n  "format": "safevote-build-1",\n', 1)
        report = json.loads(self.raw)
        for raw in (duplicate, b"", b"[]", b"\xff", self.raw[:-1], self.raw + b" ",
                    b" " * (kit_manifest.MAX_BYTES + 1), encode(dict(reversed(report.items()))),
                    encode({**report, "extra": 0}), encode({**report, "format": "safevote-build-2"}),
                    encode({**report, "platform": "linux-arm64"}),
                    encode({**report, "commit": "b" * 64})):
            with self.assertRaises(ValueError):
                self.check(raw)

    def test_only_expected_tools_and_versions(self):
        report = json.loads(self.raw)
        for name in report["tools"]:
            modified = json.loads(self.raw)
            modified["tools"][name] = "99.99.99"
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.check(encode(modified))
            del modified["tools"][name]
            with self.assertRaises(ValueError):
                self.check(encode(modified))
        report["tools"]["cc"] = "unexpected compiler override"
        with self.assertRaises(ValueError):
            self.check(encode(report))
        for original, changed in ((b"commit 111", b"commit 222"), (b"src+111", b"src+222"),
                                  (b"x86_64-unknown", b"aarch64-unknown"),
                                  (b"x86_64-unknown", b"x86_64-foo"),
                                  (b"5.0.0-src+", b"...-src+"),
                                  (b"5.0.0-src+", b"5.1.0-src+"),
                                  (b"Lean version 4.36.0", b"Lean version 4.36.1")):
            self.assertIn(original, self.raw)
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                self.check(self.raw.replace(original, changed))

    def test_reject_partial_or_unsafe_paths_without_artifacts(self):
        report = json.loads(self.raw)
        for part in report["files"]:
            modified = json.loads(self.raw)
            del modified["files"][part]
            with self.assertRaises(ValueError):
                self.check(encode(modified))
            modified = json.loads(self.raw)
            modified["files"][part].popitem()
            with self.assertRaises(ValueError):
                self.check(encode(modified))
        for path in ("build/web/../secret", "/outside", "build/web/extra.js", "build/web//a"):
            changed = json.loads(self.raw)
            changed["files"]["web"][path] = "d" * 64
            with self.assertRaises(ValueError):
                self.check(encode(changed))
        for digest in ("f" * 63, "F" * 64, 0, None):
            report["files"]["verifier"][".lake/build/bin/safevote"] = digest
            with self.assertRaises(ValueError):
                self.check(encode(report))

    def test_local_bytes_are_independent_of_manifest(self):
        forged = json.loads(self.raw)
        forged["files"]["verifier"][".lake/build/bin/safevote"] = "0" * 64
        self.check(encode(forged))  # Shape alone cannot authenticate a build.
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            self.check(encode(forged), self.built)
        for name in ("build/web/remote/offline.html", ".lake/build/bin/safevote", "build/libsafevote.so"):
            path = self.built / name
            original = path.read_bytes()
            path.write_bytes(original + b"x")
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                self.check(self.raw, self.built)
            path.unlink()
            with self.assertRaises((ValueError, FileNotFoundError)):
                self.check(self.raw, self.built)
            path.write_bytes(original)
        extra = self.built / "build/web/extra"
        extra.touch()
        with self.assertRaises(ValueError):
            self.check(self.raw, self.built)

    def test_reject_links_at_every_level(self):
        for name in (".lake", ".lake/build/bin", "build", "build/web", "build/web/remote",
                     "build/web/remote/offline.html", "build/libleanshared.so"):
            path, moved = self.built / name, self.built / "moved"
            path.rename(moved)
            path.symlink_to(moved)
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.check(self.raw, self.built)
            path.unlink()
            moved.rename(path)


if __name__ == "__main__":
    unittest.main()
