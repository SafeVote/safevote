"""Exercise OCI comparisons and builder isolation without Docker or network access."""

import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch


check = runpy.run_path(str(Path(__file__).with_name("reproduce.py")))


def image(folder, role="poll", *, version=1, extra=b"", indent=None, architecture="amd64"):
    # Take the fixture command from the actual stage, independently of the checker.
    dockerfile = Path(__file__).with_name("Dockerfile").read_text()
    stage = dockerfile.split(f" AS {role}\n", 1)[1].split("\nFROM ", 1)[0]
    [command] = [json.loads(line[4:]) for line in stage.splitlines() if line.startswith("CMD ")]
    blobs = folder / "blobs" / "sha256"
    blobs.mkdir(parents=True)

    def write(data):
        name = hashlib.sha256(data).hexdigest()
        (blobs / name).write_bytes(data)
        return {"size": len(data), "digest": "sha256:" + name}

    layers = [write(b"base"), write(b"app" + extra)]
    config = write(json.dumps({
        "architecture": architecture, "os": "linux", "version": version,
        "config": {"Cmd": command},
        "rootfs": {"diff_ids": [layer["digest"] for layer in layers]},
    }).encode())
    manifest = write(json.dumps({"config": config, "layers": layers}, indent=indent).encode())
    manifest["mediaType"] = "application/vnd.oci.image.manifest.v1+json"
    (folder / "index.json").write_text(json.dumps({"manifests": [manifest]}))
    return blobs / layers[0]["digest"][7:]


class ReproduceTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.work = Path(directory.name)
        self.created, self.removed, self.targets = [], [], []

    def run_build(self, change=None, *, roles=None):
        def run(args, *, cwd=None, stdin=None, check):
            self.assertTrue(check)
            if args[0] == "git" and "archive" in args:
                self.assertEqual(args[-1], "commit")
                args[args.index("-o") + 1].write_bytes(b"same source")
                return
            self.assertEqual(args[:2], ["docker", "buildx"])
            if args[2] == "create":
                self.assertRegex(args[-1], r"^image=moby/buildkit:v[0-9.]+@sha256:[a-f0-9]{64}$")
                self.created.append(args[args.index("--name") + 1])
            elif args[2] == "rm":
                self.removed.append(args[-1])
            else:
                self.assertEqual(args[2], "build")
                self.assertEqual(args[args.index("--builder") + 1], self.created[-1])
                self.assertEqual(stdin.read(), b"same source")
                self.assertIn("SOURCE_DATE_EPOCH=123", args)
                target = args[args.index("--target") + 1]
                self.assertEqual(args[args.index("--output") + 1],
                                 f"type=oci,dest={target},tar=false,rewrite-timestamp=true")
                self.assertEqual(args[-1], "-")
                self.targets.append((cwd.name, target))
                options = change if (cwd.name, target) == ("second", "provision") else {}
                if options == "error":
                    raise subprocess.CalledProcessError(1, args)
                image(cwd / target, (roles or {}).get(target, target), **(options or {}))

        with patch.object(subprocess, "check_output", return_value="commit 123\n"), \
                patch.object(subprocess, "run", side_effect=run), contextlib.redirect_stdout(io.StringIO()):
            check["reproduce"](self.work)

    def test_same_commit_two_clean_builders(self):
        self.run_build()
        self.assertEqual(len(set(self.created)), 2)
        self.assertEqual(self.created, self.removed)
        self.assertEqual(self.targets, [
            ("first", "poll"), ("first", "provision"), ("second", "poll"), ("second", "provision"),
        ])

    def test_poll_exported_for_both_targets(self):
        with self.assertRaisesRegex(ValueError, "unexpected default command for provision"):
            self.run_build(roles={"provision": "poll"})
        self.assertEqual(self.created, self.removed)

    def test_swapped_targets(self):
        with self.assertRaisesRegex(ValueError, "unexpected default command for poll"):
            self.run_build(roles={"poll": "provision", "provision": "poll"})

    def test_manifest_bytes_matter_even_with_matching_contents(self):
        with self.assertRaisesRegex(ValueError, "different OCI images: provision"):
            self.run_build({"indent": 2})

    def test_configuration_difference(self):
        with self.assertRaisesRegex(ValueError, "different OCI images: provision"):
            self.run_build({"version": 2})

    def test_layer_difference(self):
        with self.assertRaisesRegex(ValueError, "different OCI images: provision"):
            self.run_build({"extra": b"!"})

    def test_cleanup_after_failure(self):
        with self.assertRaises(subprocess.CalledProcessError):
            self.run_build("error")
        self.assertEqual(len(self.removed), 2)
        self.assertEqual(self.created, self.removed)

    def test_wrong_platform(self):
        image(self.work, architecture="arm64")
        with self.assertRaisesRegex(ValueError, "linux/amd64"):
            check["inspect_image"](self.work, "poll")

    def test_rehash_stored_layers(self):
        layer = image(self.work)
        layer.write_bytes(b"fake")
        with self.assertRaisesRegex(ValueError, "incorrect OCI blob"):
            check["inspect_image"](self.work, "poll")


class SnapshotTests(unittest.TestCase):
    def test_only_install_from_matching_signed_metadata(self):
        # Simulate APT's file layout, with short stand-ins for its verified releases.
        script = Path(__file__).with_name("install-build-deps.sh").read_text()
        suites = ("bookworm", "bookworm-updates", "bookworm-security")
        for suite in suites:
            digest = hashlib.sha256(suite.encode()).hexdigest()
            script, count = re.subn(rf"(?m)^check_release {suite} [0-9a-f]{{64}}$",
                                    f"check_release {suite} {digest}", script)
            self.assertEqual(count, 1)
        # The APT mock is executable, even on hosts with a noexec TMPDIR.
        build = Path(__file__).resolve().parents[2] / "build"
        build.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=build) as directory:
            root = Path(directory)
            # The mock is the only apt-get on PATH, even on a Debian test host.
            for tool in ("mktemp", "rm", "chmod", "mkdir", "cat", "cp"):
                (root / tool).symlink_to(shutil.which(tool))
            checksum = root / "sha256sum"
            if shutil.which("sha256sum"):
                checksum.symlink_to(shutil.which("sha256sum"))
            else:
                (root / "shasum").symlink_to(shutil.which("shasum"))
                checksum.write_text('#!/bin/sh\nexec shasum -a 256 "$@"\n')
                checksum.chmod(0o755)
            apt = root / "apt-get"
            apt.write_text("""#!/bin/sh
set -eu
echo "$@" >> calls
for arg do
    case "$arg" in
        Dir::Etc::sourcelist=*) cp "${arg#*=}" sources ;;
        Dir::State::lists=*) lists=${arg#*=} ;;
        install) echo installed > result; exit 0 ;;
        update) test "$fault" != update || exit 100 ;;
    esac
done
for suite in bookworm bookworm-updates bookworm-security; do
    [ "$fault" != missing ] || continue
    file=$lists/snapshot_dists_${suite}_InRelease
    printf %s "$suite" > "$file"
    if [ "$fault" = "$suite" ]; then echo changed >> "$file"; fi
done
""")
            apt.chmod(0o755)
            for fault in ("update", "missing", *suites, "none"):
                with self.subTest(fault=fault):
                    env = dict(os.environ, PATH=directory, fault=fault)
                    run = subprocess.run(["/bin/sh", "-c", script, "test", "python3"], env=env,
                                         cwd=root, text=True, capture_output=True)
                    self.assertEqual(run.returncode == 0, fault == "none", run.stderr)
                    self.assertEqual((root / "result").exists(), fault == "none")
            calls = (root / "calls").read_text().splitlines()
            for call in calls:
                self.assertIn("Dir::Etc::sourceparts=-", call)
            self.assertIn("APT::Update::Error-Mode=any update", calls[-2])
            self.assertTrue(calls[-1].endswith("install -y --no-install-recommends python3"))
            lines = (root / "sources").read_text().splitlines()
            self.assertEqual(len(lines), 3)
            for line, suite in zip(lines, suites):
                archive = "debian-security" if suite == "bookworm-security" else "debian"
                self.assertRegex(line, r"^deb \[signed-by=/usr/share/keyrings/debian-archive-keyring\.gpg "
                                 rf"check-valid-until=no\] http://snapshot\.debian\.org/archive/{archive}/"
                                 rf"[0-9]{{8}}T[0-9]{{6}}Z/ {suite} main$")


if __name__ == "__main__":
    unittest.main()
