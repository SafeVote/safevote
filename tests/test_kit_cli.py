"""Exercise the release CLI and its isolated worker without downloads or builds."""
from contextlib import ExitStack, redirect_stderr, redirect_stdout
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/release-kit.py"
spec = importlib.util.spec_from_file_location("release_kit", SCRIPT)
cli = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cli)
worker = cli.kit_build
COMMIT = "ab" * 32


def stage_wasm(source, kit, work):
    (work / "wasm").mkdir()
    return {}


class KitCliTests(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.root = Path(self.stack.enter_context(tempfile.TemporaryDirectory())).resolve()
        self.kit = self.root / "kit"
        self.kit.mkdir()
        self.output = self.root / "build output"
        self.pin = cli.kit_inventory.write(self.kit, COMMIT)
        self.policy = self.root / "caller policy"
        self.signature = self.root / "signature"
        self.policy.touch()
        self.signature.touch()
        self.approval = ["--allowed-signers", self.policy, "--identity", "reviewer",
                         "--signature", self.signature]

    def invoke(self, command, *args):
        with redirect_stdout(io.StringIO()) as out:
            cli.main([command, str(self.kit), *map(str, args)])
        return out.getvalue()

    def test_create_requires_android_from_archived_source(self):
        enter = self.stack.enter_context
        enter(redirect_stderr(io.StringIO()))
        enter(patch.object(cli.kit_source, "acquire", return_value=COMMIT))
        archived = self.root / "archived"
        enter(patch.object(cli.kit_source, "prepare", return_value=archived))
        for component in (cli.kit_actions, cli.kit_toolchain, cli.kit_npm, cli.kit_browsers, cli.kit_wasm, cli.kit_veil,
                          cli.kit_veil_downloads, cli.kit_widgets):
            enter(patch.object(component, "acquire"))
            enter(patch.object(component, "verify"))
        # The optional workspace is determined from verified npm inputs.
        # Toolchain collection needs to know whether that workspace exists.
        def workspace(source, stage):
            cli.kit_npm.verify.assert_called_once_with(source, stage)

        def toolchain(source, stage):
            cli.kit_actions.acquire.assert_called_once_with(archived, stage)
            cli.kit_actions.verify.assert_called_once_with(archived, stage)
            cli.kit_browsers.acquire.assert_called_once_with(archived, stage)
            cli.kit_browsers.verify.assert_called_once_with(archived, stage)
            for package in (cli.kit_veil, cli.kit_veil_downloads, cli.kit_widgets):
                package.verify.assert_called_once_with(source, stage)
                package.acquire.assert_called_once_with(source, stage)

        cli.kit_veil.acquire.side_effect = workspace
        cli.kit_toolchain.acquire.side_effect = toolchain
        acquire = enter(patch.object(cli.kit_android, "acquire"))
        verify = enter(patch.object(cli.kit_android, "verify", side_effect=ValueError("bad Android pin")))
        with self.assertRaisesRegex(ValueError, "bad Android pin"):
            cli.create(self.output)
        self.assertFalse(self.output.exists())
        cli.kit_veil.acquire.assert_called_once()
        self.assertEqual(cli.kit_veil.acquire.call_args_list, cli.kit_veil.verify.call_args_list)
        self.assertEqual(cli.kit_veil.acquire.call_args.args[0], archived)
        acquire.assert_called_once()
        self.assertEqual(acquire.call_args.args[0], archived)
        self.assertEqual(verify.call_args_list, acquire.call_args_list)

    def test_missing_or_partial_trust(self):
        for command, args in [
            ("mirror", ["--output", self.output]), ("mirror", ["--digest", self.pin]),
            ("verify", []), ("build", ["--output", self.output]),
            ("reproduce", ["--output", self.output, "--signature", self.signature]),
            ("verify", ["--digest", self.pin, "--allowed-signers", self.policy]),
            ("verify", ["--digest", self.pin, "--identity", ""]),
            ("verify", ["--digest", "", *self.approval]),
            ("verify", ["--digest", self.pin.upper()]),
            ("approve", ["--key", self.policy, "--signature", self.signature]),
        ]:
            with self.subTest(command=command, args=args), redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit) as error:
                    self.invoke(command, *args)
                self.assertEqual(error.exception.code, 2)

    def test_policy_and_independent_digest_must_both_pass(self):
        with patch.object(cli.kit_approval, "_run") as ssh, patch.object(worker, "verify") as verify:
            verify.return_value = COMMIT
            self.assertEqual(self.invoke("verify", *self.approval), COMMIT + "\n")
            ssh.assert_called_once_with("verify", (self.kit / "inventory.json").read_bytes(),
                                        "-I", "reviewer", "-f", str(self.policy), "-s", str(self.signature))
            verify.assert_called_once_with(self.kit, self.pin)
            verify.reset_mock()
            ssh.reset_mock()
            with self.assertRaises(ValueError):
                self.invoke("verify", "--digest", "0" * 64, *self.approval)
            ssh.assert_not_called()
            ssh.side_effect = ValueError("unapproved")
            with self.assertRaisesRegex(ValueError, "unapproved"):
                self.invoke("verify", "--digest", self.pin, *self.approval)
            verify.assert_not_called()

    def test_mirror_uses_approved_digest_without_resolving_destination(self):
        alias = self.root / "alias"
        alias.symlink_to(self.output)
        with patch.object(cli.kit_approval, "verify_approval") as verify, \
                patch.object(cli.kit_mirror, "copy_verified", return_value=COMMIT) as copy:
            self.assertEqual(self.invoke("mirror", *self.approval, "--output", alias), COMMIT + "\n")
            verify.assert_called_once_with(self.kit, self.policy, "reviewer", self.signature,
                                           expected=self.pin)
            copy.assert_called_once_with(self.kit, alias, self.pin)
            copy.reset_mock()
            verify.side_effect = ValueError("unapproved")
            with self.assertRaisesRegex(ValueError, "unapproved"):
                self.invoke("mirror", *self.approval, "--output", self.output)
            copy.assert_not_called()

    def test_wrong_pin_or_source_stops_before_unpacking(self):
        with patch.object(cli.kit_source, "verify", return_value="cd" * 32) as source, \
                patch.object(cli.kit_source, "prepare") as unpack, \
                patch.object(cli.kit_approval, "sign_approval") as sign:
            with self.assertRaises(ValueError):
                self.invoke("verify", "--digest", "0" * 64)
            source.assert_not_called()
            with self.assertRaises(ValueError):
                self.invoke("approve", "--digest", self.pin, "--key", self.policy,
                            "--signature", self.root / "new.sig")
            source.assert_called_once()
            unpack.assert_not_called()
            sign.assert_not_called()

    def test_new_output_outside_kit(self):
        self.output.mkdir()
        alias = self.root / "alias"
        alias.symlink_to(self.kit, target_is_directory=True)
        dangling = self.root / "dangling"
        dangling.symlink_to(self.root / "missing")
        outputs = [self.output, dangling, self.kit / "new", alias / "new"]
        case_alias = self.root / "KIT"
        if case_alias.exists() and case_alias.samefile(self.kit):
            outputs.append(case_alias / "subdir/new")
        with patch.object(subprocess, "run") as launch:
            for output in outputs:
                with self.subTest(output=output), self.assertRaises(ValueError):
                    self.invoke("build", "--digest", self.pin, "--output", output)
            launch.assert_not_called()

    def test_bootstrap_uses_only_host_tools_and_isolation(self):
        with patch.dict(os.environ, {"PATH": "/caller", "MAKEFLAGS": "-n", "NODE_OPTIONS": "caller"}), \
                patch("shutil.which", side_effect=AssertionError("host lookup")), patch.object(subprocess, "run") as launch, \
                patch("platform.system", return_value="Linux"), patch.object(worker, "isolated_linux", return_value=False):
            self.invoke("reproduce", "--digest", self.pin, "--output", self.output, "--checks")
        launch.assert_called_once()
        args, options = launch.call_args
        command = args[0]
        self.assertIn("--net", command)
        self.assertIn("-IB", command)
        self.assertEqual(command[-5:], [str(self.kit), self.pin, str(self.output), "1", "1"])
        self.assertEqual(set(options["env"]), {"PATH"})
        self.assertEqual(options["env"]["PATH"], "/usr/bin:/bin:/usr/sbin:/sbin")
        self.assertEqual(options["cwd"], "/")
        self.assertTrue(options["check"])

    def test_full_model_selection_crosses_the_sandbox(self):
        for action in ("build", "reproduce"):
            with self.subTest(command=action), \
                    patch.object(worker, "isolated_command", return_value=["isolate"]), \
                    patch.object(subprocess, "run") as launch:
                self.invoke(action, "--digest", self.pin, "--output", self.output, "--models")
                self.assertEqual(launch.call_args.args[0][-2:], ["models", str(int(action == "reproduce"))])

    def test_private_selection_crosses_sandbox_and_keeps_archive_local(self):
        for action in ("build", "reproduce"):
            with self.subTest(command=action), patch.dict(os.environ, {"HACL": "/caller/archive"}), \
                    patch.object(worker, "isolated_command", return_value=["isolate"]), \
                    patch.object(subprocess, "run") as launch:
                self.invoke(action, "--digest", self.pin, "--output", self.output, "--private-hacl", "--checks")
                args, options = launch.call_args
                self.assertEqual(args[0][-3:], ["1", str(int(action == "reproduce")), "--private-hacl"])
                self.assertNotIn("HACL", options["env"])

    def test_private_comparison_rechecks_output_before_publication(self):
        for change, reason in (("clean", None), ("different", "builds differ: libsafevote"),
                               ("lost-notice", "unexpected private"), ("replaced", "changed before comparison"),
                               ("extra", "unexpected private"), ("forged", r"private HACL\* manifest changed"),
                               ("redirected", "regular release artifact"), ("rewritten", "release manifest changed")):
            with self.subTest(change=change):
                self.private_comparison(self.output / change, change, reason)

    def private_comparison(self, output, change, reason):
        def fixture(kit, digest, folder, checks, second, *, private_hacl, models=False):
            self.assertTrue(private_hacl)
            pair = folder / "source/build/native-hacl"
            pair.mkdir(parents=True)
            manifest = pair.parent / "manifest.json"
            manifest.write_bytes(json.dumps(dict(commit=COMMIT, platform="linux-x64")).encode())
            for name in ("libsafevote.so", "libleanshared.so", "HACL-LICENSE", "KaRaMeL-NOTICE"):
                (pair / name).write_text(name)
            if second and change == "different":
                (pair / "libsafevote.so").write_bytes(b"different")
            hashes = {p.name: worker.kit_manifest.hash_file(p) for p in pair.iterdir()}
            report = worker.private_manifest(manifest.read_bytes(), digest, hashes)
            (pair.parent / "private-manifest.json").write_bytes(report.encoded)
            return manifest, report

        def compare(*args, **kwargs):
            # Both snapshots have already passed the checks in their own build.
            first = output / "first/source/build/native-hacl"
            report = first.parent / "private-manifest.json"
            if change == "forged":
                # A second builder could have changed both files to the same bytes.
                for directory in (first.parent, output / "second/deeper/source/build"):
                    (directory / report.name).write_bytes(b"{}\n")
            elif change == "redirected":
                report.unlink()
                report.symlink_to(output / "second/deeper/source/build" / report.name)
            elif change == "rewritten":
                for directory in (first.parent, output / "second/deeper/source/build"):
                    (directory / "manifest.json").write_bytes(b'{"commit":"other","platform":"linux-x64"}')
            elif change == "lost-notice":
                (first / "KaRaMeL-NOTICE").unlink()
            elif change == "replaced":
                (first / "libleanshared.so").write_bytes(b"replaced")
            elif change == "extra":
                (output / "second/deeper/source/build/native-hacl/unexpected").touch()

        argv = [str(SCRIPT), str(self.kit), self.pin, str(output), "0", "1", "--private-hacl"]
        with patch.object(sys, "argv", argv), patch.object(worker, "isolated_linux", return_value=True), \
                patch.dict(os.environ), patch.object(worker, "build", side_effect=fixture), \
                patch.object(subprocess, "run", side_effect=compare) as ordinary, redirect_stdout(io.StringIO()):
            if reason:
                with self.assertRaisesRegex(ValueError, reason):
                    worker.main()
                self.assertFalse((output / "manifest.json").exists())
                self.assertFalse((output / "private-manifest.json").exists())
            else:
                worker.main()
                for name in ("manifest.json", "private-manifest.json"):
                    saved = (output / name).read_bytes()
                    self.assertEqual(saved, (output / "first/source/build" / name).read_bytes())
                    self.assertEqual(saved, (output / "second/deeper/source/build" / name).read_bytes())
            ordinary.assert_called_once()

    def test_full_models_reject_core_only_kit_before_bootstrap(self):
        with patch.dict(os.environ), patch.object(tempfile, "tempdir", None), \
                patch.object(os, "umask"), patch.object(worker, "check", return_value=(self.root, COMMIT)), \
                patch.object(cli.kit_toolchain, "prepare") as prepare:
            with self.assertRaisesRegex(ValueError, "SAFEVOTE_KIT_VEIL_PACKAGES"):
                worker.build(self.kit, self.pin, self.output, False, False, models=True)
            prepare.assert_not_called()

    def test_action_verification_failure_stops_before_bootstrap(self):
        enter = self.stack.enter_context
        enter(patch.dict(os.environ))
        enter(patch.object(tempfile, "tempdir", None))
        enter(patch.object(os, "umask"))
        source = self.root / "archived"
        enter(patch.object(cli.kit_source, "verify", return_value=COMMIT))
        enter(patch.object(cli.kit_source, "prepare", return_value=source))
        verify = enter(patch.object(cli.kit_actions, "verify", side_effect=ValueError("wrong action tree")))
        archive = enter(patch.object(worker.kit_archive_tools, "prepare"))
        compiler = enter(patch.object(cli.kit_toolchain, "prepare"))
        with self.assertRaisesRegex(ValueError, "wrong action tree"):
            worker.build(self.kit, self.pin, self.output, False, False)
        verify.assert_called_once_with(source, self.kit)
        archive.assert_not_called()
        compiler.assert_not_called()

    def test_browser_verification_follows_npm_before_bootstrap(self):
        enter = self.stack.enter_context
        source = self.root / "archived"
        enter(patch.object(cli.kit_source, "verify", return_value=COMMIT))
        enter(patch.object(cli.kit_source, "prepare", return_value=source))
        for component in (cli.kit_actions, cli.kit_archive_tools, cli.kit_toolchain, cli.kit_wasm, cli.kit_npm):
            enter(patch.object(component, "verify"))
        def reject(root, kit):
            cli.kit_npm.verify.assert_called_once_with(root, kit)
            raise ValueError("wrong browser pair")
        verify = enter(patch.object(cli.kit_browsers, "verify", side_effect=reject))
        with self.assertRaisesRegex(ValueError, "wrong browser pair"):
            worker.check(self.kit, self.pin, self.root)
        verify.assert_called_once_with(source, self.kit)

    def test_unknown_worker_mode_cannot_skip_checks(self):
        argv = [str(SCRIPT), str(self.kit), self.pin, str(self.output), "model", "0"]
        with patch.object(sys, "argv", argv), patch.object(worker, "build") as build:
            with self.assertRaisesRegex(ValueError, "worker mode"):
                worker.main()
            build.assert_not_called()

    def test_linux_worker_refuses_nonisolated_start(self):
        argv = [str(SCRIPT), str(self.kit), self.pin, str(self.output), "0", "0"]
        with patch.object(sys, "argv", argv), patch("platform.system", return_value="Linux"), \
                patch.object(worker, "isolated_linux", return_value=False), patch.object(worker, "build") as build:
            with self.assertRaises(ValueError):
                worker.main()
            build.assert_not_called()
            self.assertFalse(self.output.exists())

    def test_failed_comparison_does_not_publish(self):
        def fixture(kit, digest, folder, checks, second, *, models=False, private_hacl=False):
            folder.mkdir(parents=True)
            manifest = folder / "manifest.json"
            manifest.write_text("second" if second else "first")
            return manifest, None

        argv = [str(SCRIPT), str(self.kit), self.pin, str(self.output), "0", "1"]
        with patch.object(sys, "argv", argv), patch.object(worker, "isolated_linux", return_value=True), \
                patch.dict(os.environ), patch.object(worker, "build", side_effect=fixture), \
                patch.object(subprocess, "run", side_effect=subprocess.CalledProcessError(1, "compare")):
            with self.assertRaises(subprocess.CalledProcessError):
                worker.main()
            self.assertFalse((self.output / "manifest.json").exists())

    def test_build_rejects_an_edit_left_by_make(self):
        self.reject_edited_build("source/Makefile", "Changed tracked build input: Makefile")

    def test_build_rejects_an_extra_wasm_input_before_accepting_manifest(self):
        self.reject_edited_build("wasm/extra.h", "prepared Wasm inputs changed")

    def reject_edited_build(self, path, reason):
        # Use a real, tiny Git archive. Only replace the external build and tool inputs.
        repo = self.root / "checkout"
        repo.mkdir()
        (repo / "Makefile").write_text("verify:\n")
        for command in (["init", "-q", "--template="], ["add", "Makefile"], ["commit", "-qm", "inputs"]):
            subprocess.run(["git", "-c", "user.name=Builder", "-c", "user.email=test@example.invalid",
                            "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false", *command],
                           cwd=repo, check=True)
        commit = cli.kit_source.acquire(repo, self.kit)
        (self.kit / "inventory.json").unlink()
        pin = cli.kit_inventory.write(self.kit, commit)
        enter = self.stack.enter_context
        enter(patch.dict(os.environ))
        enter(patch.object(tempfile, "tempdir", None))
        enter(patch.object(os, "umask"))
        enter(redirect_stdout(io.StringIO()))
        enter(patch.object(cli.kit_actions, "verify"))
        enter(patch.object(cli.kit_actions, "prepare", return_value=self.output / "ci-actions"))
        enter(patch.object(cli.kit_actions, "verify_tree"))
        for component in (cli.kit_toolchain, cli.kit_npm, cli.kit_wasm, cli.kit_android):
            enter(patch.object(component, "verify"))
            enter(patch.object(component, "prepare", return_value={}))

        cli.kit_wasm.prepare.side_effect = stage_wasm
        cli.kit_toolchain.prepare.return_value = {"LAKE": str(self.output / "lean/bin/lake")}
        enter(patch.object(worker, "native_inputs"))

        def edit(command, *, cwd, check):
            self.assertEqual(command[0], "make")
            (self.output / path).write_text("edited:\n")

        enter(patch.object(subprocess, "run", side_effect=edit))
        validate = enter(patch.object(worker.kit_manifest, "verify"))
        with self.assertRaisesRegex(ValueError, reason):
            worker.build(self.kit, pin, self.output, False, False)
        validate.assert_not_called()

    def test_reproduce_uses_two_fresh_trees_and_compares_before_publication(self):
        self.reproduce("1")

    def test_full_models_run_only_on_first_build(self):
        self.reproduce("models")

    def reproduce(self, mode):
        # Run the child entry point in this process, restoring every process-wide change.
        enter = self.stack.enter_context
        enter(patch.dict(os.environ, {"PATH": "/bootstrap"}, clear=True))
        enter(patch.object(tempfile, "tempdir", None))
        enter(patch.object(os, "umask"))
        enter(patch.object(worker, "isolated_linux", return_value=True))
        self.kit = self.root / "kit-with-veil"
        (self.kit / "veil").mkdir(parents=True)
        self.pin = cli.kit_inventory.write(self.kit, COMMIT)
        enter(patch.object(sys, "argv", [str(SCRIPT), str(self.kit), self.pin, str(self.output), mode, "1"]))
        source_checks = enter(patch.object(cli.kit_source, "verify", return_value=COMMIT))
        enter(redirect_stdout(io.StringIO()))
        validate = enter(patch.object(worker.kit_manifest, "verify"))
        trees = []

        def unpack(root, kit, work):
            self.assertEqual(kit, self.kit)
            self.assertNotIn("FIRST_BUILD_ONLY", os.environ)
            self.assertEqual(os.environ["PATH"], "/bootstrap")
            self.assertEqual(Path(os.environ["HOME"]), work / "home")
            self.assertEqual(Path(tempfile.gettempdir()), work / "tmp")
            source = work / "source"
            source.mkdir()
            trees.append(source)
            return source

        enter(patch.object(cli.kit_source, "prepare", side_effect=unpack))
        action_check = enter(patch.object(cli.kit_actions, "verify"))
        action_stage = enter(patch.object(cli.kit_actions, "prepare", side_effect=lambda src, kit, dest: dest))
        action_recheck = enter(patch.object(cli.kit_actions, "verify_tree"))
        archive_prepare = worker.kit_archive_tools.prepare

        def bootstrap(source, kit, folder):
            action_check.assert_called_with(source, kit)
            action_stage.assert_called_with(source, kit, folder / "ci-actions")
            return archive_prepare(source, kit, folder)

        enter(patch.object(worker.kit_archive_tools, "prepare", side_effect=bootstrap))
        for component in (cli.kit_toolchain, cli.kit_npm, cli.kit_browsers, cli.kit_wasm, cli.kit_veil,
                          cli.kit_veil_downloads, cli.kit_widgets):
            enter(patch.object(component, "verify"))
            enter(patch.object(component, "prepare", return_value={"FIRST_BUILD_ONLY": "set"}))

        cli.kit_wasm.prepare.side_effect = stage_wasm
        cli.kit_toolchain.prepare.side_effect = lambda root, kit, work: {"LAKE": str(work / "lean/bin/lake")}
        cli.kit_veil_downloads.prepare.return_value = {"CURL": "pinned-adapter"}
        cli.kit_widgets.prepare.return_value = {"npm_config_cache": "model-cache"}
        model = enter(patch.object(worker.kit_veil_run, "run"))
        captures = []

        def capture(prefix):
            self.assertEqual(prefix, trees[-1].parent / "lean")
            self.assertFalse((trees[-1] / "build").exists())
            captures.append(worker.kit_manifest.NativeInputs("clang version 1.0", str(len(trees)) * 64))
            return captures[-1]

        enter(patch.object(worker, "native_inputs", side_effect=capture))
        check_android = enter(patch.object(cli.kit_android, "verify"))
        stage_android = enter(patch.object(cli.kit_android, "prepare", return_value={}))

        def simulate(command, *, cwd, check):
            self.assertTrue(check)
            self.assertFalse((self.output / "manifest.json").exists())
            if command[0] == "make":
                self.assertEqual(cwd, trees[-1])
                self.assertNotIn("CURL", os.environ)
                self.assertNotIn("npm_config_cache", os.environ)
                self.assertEqual(model.call_count, len(trees) - 1)
                cli.kit_veil.verify.assert_called_with(cwd, self.kit)
                for package in (cli.kit_veil, cli.kit_veil_downloads, cli.kit_widgets):
                    package.prepare.assert_called_with(cwd, self.kit, cwd.parent)
                check_android.assert_called_with(cwd, self.kit)
                stage_android.assert_called_with(cwd, self.kit, cwd.parent)
                self.assertIn("COMMIT=" + COMMIT, command)
                self.assertIn("manifest", command)
                self.assertIn("verify", command)
                self.assertEqual("proofs" in command, len(trees) == 1)
                self.assertEqual("spec" in command, len(trees) == 1)
                self.assertEqual("independent-kernel" in command, mode == "models" and len(trees) == 1)
                report = {"commit": COMMIT, "files": {"web": [], "native": [], "verifier": []}}
                (cwd / "build").mkdir()
                (cwd / "build/manifest.json").write_text(json.dumps(report))
            else:
                self.assertEqual(command, ["node", "scripts/manifest.ts", "compare",
                                            *(tree / "build/manifest.json" for tree in trees)])

        run = enter(patch.object(subprocess, "run", side_effect=simulate))
        worker.main()
        self.assertEqual(run.call_count, 3)
        model.assert_called_once_with(trees[0], self.kit, trees[0].parent,
                                      {"CURL": "pinned-adapter", "npm_config_cache": "model-cache"},
                                      full=mode == "models")
        self.assertEqual(len(set(trees)), 2)
        self.assertEqual([c.args for c in action_recheck.call_args_list],
                         [(source, self.kit, source.parent / "ci-actions") for source in trees])
        self.assertEqual([call.kwargs["built"] for call in source_checks.call_args_list
                          if "built" in call.kwargs], trees)
        self.assertEqual(validate.call_count, 2)
        self.assertEqual(len(captures), 2)
        for tree, call, native in zip(trees, validate.call_args_list, captures):
            self.assertEqual(call.args, (tree, self.kit, (tree / "build/manifest.json").read_bytes(), COMMIT))
            self.assertEqual(call.kwargs, {"built": tree, "native": native})
        self.assertFalse((self.output / "private-manifest.json").exists())
        self.assertEqual((self.output / "manifest.json").read_bytes(),
                         (trees[0] / "build/manifest.json").read_bytes())


if __name__ == "__main__":
    unittest.main()
