"""Offline CLI and worker preflight with a miniature optional Veil profile."""
from contextlib import ExitStack, redirect_stderr, redirect_stdout
import hashlib
import io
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
sys.path.insert(0, str(ROOT / "tests"))
from test_kit_cli import cli
from test_kit_npm import locked, tarball
from test_kit_veil import commit, quint


def inputs(base):
    source, cache, packages = base / "source", base / "cache", base / "packages"
    cli.kit_wasm._init(source)
    (source / "scripts").mkdir()
    (source / "third_party").mkdir()
    cache.mkdir()
    for name in (".node-version", "lean-toolchain"):
        shutil.copyfile(ROOT / name, source / name)

    # Only verify the pinned bytes. A compiler or installer must never run.
    files = ("node-toolchain.sha256", "lean-toolchain.sha256",
             "scripts/kit_elan.sha256", "scripts/kit_veil_lean.sha256")
    for path, url in zip(files, cli.kit_toolchain._releases(ROOT, veil=True)):
        blob = cache / Path(url).name
        blob.write_bytes(blob.name.encode())
        (source / path).write_text(f"{hashlib.sha256(blob.read_bytes()).hexdigest()}  {url}\n")
    releases = cli.kit_veil_downloads._releases(ROOT)
    with (source / "scripts/kit_veil_downloads.sha256").open("w") as out:
        for name, (url, _, package) in releases.items():
            blob = (cache if package else source / "third_party") / name
            blob.write_bytes(name.encode())
            print(hashlib.sha256(blob.read_bytes()).hexdigest(), url, sep="  ", file=out)

    # The two widget projects can share one lock and one npm blob.
    seed = base / "seed"
    cli.kit_wasm._init(seed)
    widget = seed / "widget"
    widget.mkdir()
    data = tarball("toy")
    project = {"name": "widget", "version": "1.0.0", "dependencies": {"toy": "^1.0.0"}}
    lock = {"lockfileVersion": 3, "packages": {"": project, "node_modules/toy": locked("toy", data)}}
    (widget / "package.json").write_text(json.dumps(project))
    (widget / "package-lock.json").write_text(json.dumps(lock))
    head = commit(seed)
    pins = json.loads((ROOT / "scripts/kit_veil.json").read_bytes())
    for name, info in pins["sources"].items():
        info["commit"] = head
        shutil.copytree(seed, packages / name)
    quint(source, base, pins, [("dist/src/lean/Quint.lean", b"import Quint.Test"),
                               ("dist/src/lean/Quint/Test.lean", b"-- fixture")])
    for content in (data, next((base / "npm").glob("*.tgz")).read_bytes()):
        path = cli.kit_npm._content(cache, hashlib.sha512(content).hexdigest())
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    return source, commit(source), cache, packages


class VeilPreflight(unittest.TestCase):
    def test_profile_selected_and_checked_before_build(self):
        with ExitStack() as stack:
            enter = stack.enter_context
            base = Path(enter(tempfile.TemporaryDirectory())).resolve()
            popen = subprocess.Popen

            def git_only(command, *args, **kwargs):
                self.assertEqual(command[0], "git", command)
                self.assertNotIn("fetch", command)
                return popen(command, *args, **kwargs)

            enter(patch.object(subprocess, "Popen", git_only))
            source, revision, cache, packages = inputs(base)
            # All 12 names point at the same tiny Git tree. Process each distinct
            # pack once, preserving a fresh checkout for each verifier invocation.
            checkout = cli.kit_wasm.checkout_git
            checked = {}

            def unpack(folder, info, destination, *, directory_link=None):
                key = (info["commit"], (folder / info["pack"]).read_bytes(), directory_link)
                if key not in checked:
                    checked[key] = base / f"checked-{len(checked)}"
                    checkout(folder, info, checked[key], directory_link=directory_link)
                shutil.copytree(checked[key], destination)

            enter(patch.object(cli.kit_wasm, "checkout_git", unpack))
            enter(patch.object(cli, "ROOT", source))
            for component in (cli.kit_actions, cli.kit_wasm, cli.kit_android):
                enter(patch.object(component, "acquire"))
                enter(patch.object(component, "verify"))
            enter(redirect_stderr(io.StringIO()))
            enter(patch.dict(os.environ, SAFEVOTE_KIT_DOWNLOADS=str(cache), npm_config_cache=str(cache)))
            os.environ.pop("SAFEVOTE_KIT_VEIL_PACKAGES", None)
            core, full = base / "core", base / "full"
            core_pin = cli.create(core)
            os.environ["SAFEVOTE_KIT_VEIL_PACKAGES"] = str(packages)
            full_pin = cli.create(full)
            self.assertFalse((core / "veil").exists())
            self.assertTrue((full / "veil").is_dir())
            shutil.rmtree(cache)
            shutil.rmtree(packages)
            shutil.rmtree(source)
            # The collector's settings must have no effect on offline consumers.
            for kit, pin in ((core, core_pin), (full, full_pin)):
                if kit == full:
                    os.environ.pop("SAFEVOTE_KIT_VEIL_PACKAGES")
                with redirect_stdout(io.StringIO()) as out:
                    cli.main(["verify", str(kit), "--digest", pin])
                self.assertEqual(out.getvalue(), revision + "\n")

            # Even a newly pinned outer inventory must not bless missing or
            # substituted inputs. Exercise the same preflight with --checks off.
            enter(patch.object(os, "umask"))
            prepare = enter(patch.object(cli.kit_toolchain, "prepare",
                                         side_effect=AssertionError("premature extraction")))
            for name, reason in (("veil/Lasso.pack", "Veil inventory"),
                                 ("veil-downloads/cvc5-*.zip", "SHA-256 mismatch"),
                                 ("widgets/*.tgz", "widget npm inventory"),
                                 ("toolchain/lean-4.35.*", "toolchain kit contents")):
                with self.subTest(name=name), tempfile.TemporaryDirectory(dir=base) as temp:
                    kit = Path(temp) / "kit"
                    shutil.copytree(full, kit)
                    target, = kit.glob(name)
                    if name.startswith("veil-downloads/"):
                        target.write_bytes(b"substitute")
                    else:
                        target.unlink()
                    (kit / "inventory.json").unlink()
                    pin = cli.kit_inventory.write(kit, revision)
                    with patch.dict(os.environ), patch.object(tempfile, "tempdir", None), \
                            self.assertRaisesRegex(ValueError, reason):
                        cli.kit_build.build(kit, pin, Path(temp) / "build", False, False)
            prepare.assert_not_called()


if __name__ == "__main__":
    unittest.main()
