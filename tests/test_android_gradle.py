"""Offline checks of the installed Android build tool against a tiny pinned ZIP."""
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile

SOURCE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SOURCE / "scripts"))
import android_gradle as gradle


class AndroidGradleTests(unittest.TestCase):
    def setUp(self):
        # The real check uses X_OK. A system temporary mount may be noexec.
        build = SOURCE / "build"
        build.mkdir(exist_ok=True)
        temp = tempfile.TemporaryDirectory(dir=build)
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()
        self.root = self.base / "gradle-8.10.2"
        self.launcher = self.root / "bin/gradle"
        self.jar = self.root / "lib/plugins/test.jar"
        self.archive = self.base / "retained gradle.zip"
        for path in (self.launcher.parent, self.jar.parent, self.root / "init.d"):
            path.mkdir(parents=True)
        self.launcher.write_bytes(b"#!/bin/sh\ntouch gradle-ran\nexit 1\n")
        self.launcher.chmod(0o755)
        self.jar.write_bytes(b"sample plugin")
        with ZipFile(self.archive, "w") as archive:
            for path in [self.root, *self.root.rglob("*")]:
                archive.write(path, path.relative_to(self.base))
        pins = self.base / "ui/kotlin"
        pins.mkdir(parents=True)
        (pins / "maven.sha256").touch()
        digest = hashlib.sha256(self.archive.read_bytes()).hexdigest()
        (pins / "gradle.sha256").write_text(
            f"{digest}  https://services.gradle.org/distributions/gradle-8.10.2-bin.zip\n")

    def verify(self):
        gradle.verify(self.base, self.archive, self.launcher)

    def test_compare_without_running_the_tools(self):
        self.verify()
        os.utime(self.jar, (1, 1))
        self.verify()
        with self.assertRaises(ValueError):
            gradle.verify(self.base, self.archive, Path("gradle"))
        with self.assertRaises(ValueError):
            gradle.verify(self.base, self.archive, self.root / "bin/other")
        self.launcher.chmod(0o644)
        with self.assertRaises(ValueError):
            self.verify()

    def test_reject_replaced_zip_before_comparing_files(self):
        self.archive.write_bytes(b"not the pinned archive")
        with self.assertRaisesRegex(ValueError, "source pin"):
            self.verify()

    def test_reject_changed_missing_or_extra_files(self):
        self.jar.write_bytes(b"sample plugiN")
        with self.assertRaisesRegex(ValueError, "Changed Gradle file"):
            self.verify()
        self.jar.unlink()
        with self.assertRaisesRegex(ValueError, "Missing Gradle entry"):
            self.verify()
        self.jar.write_bytes(b"sample plugin")
        (self.root / "init.d/local.gradle").write_bytes(b"unreviewed")
        with self.assertRaisesRegex(ValueError, "Unexpected Gradle entry"):
            self.verify()

    def test_reject_links_even_to_the_same_bytes(self):
        other = self.base / "outside"
        self.jar.rename(other)
        self.jar.symlink_to(other)
        with self.assertRaises(ValueError):
            self.verify()
        self.jar.unlink()
        os.link(other, self.jar)
        with self.assertRaises(ValueError):
            self.verify()
        other.unlink()
        self.verify()
        link = self.base / "linked"
        link.symlink_to(self.root)
        with self.assertRaises(ValueError):
            gradle.verify(self.base, self.archive, link / "bin/gradle")

    def test_make_checks_the_actual_launcher_before_either_apk(self):
        # No Maven acquisition, SDK, network or real Gradle needed.
        shutil.copyfile(SOURCE / "Makefile", self.base / "Makefile")
        (self.base / "scripts").mkdir()
        for name in ("android_gradle", "kit_android", "kit_inventory", "kit_mirror",
                     "kit_toolchain", "android_maven"):
            shutil.copyfile(SOURCE / f"scripts/{name}.py", self.base / f"scripts/{name}.py")

        def run(goal):
            return subprocess.run(
                ["make", "-o", "android-deps", goal, f"GRADLE={self.launcher}"],
                env=dict(PATH=os.environ["PATH"], SAFEVOTE_ANDROID_GRADLE_ZIP=str(self.archive)),
                cwd=self.base, capture_output=True)

        result = run("android-gradle-check")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.launcher.write_bytes(self.launcher.read_bytes() + b"# changed\n")
        for target in ("android-apk", "android-unsigned-apk"):
            result = run(target)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(b"Changed Gradle file: gradle-8.10.2/bin/gradle", result.stderr)
            self.assertFalse((self.base / "gradle-ran").exists())


if __name__ == "__main__":
    unittest.main()
