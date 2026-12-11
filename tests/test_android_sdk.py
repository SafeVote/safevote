"""Offline checks of the two externally supplied Android SDK packages."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import android_sdk as sdk


class AndroidSdkTests(unittest.TestCase):
    def setUp(self):
        # The real check uses X_OK. A system temporary mount may be noexec.
        build = ROOT / "build"
        build.mkdir(exist_ok=True)
        temp = tempfile.TemporaryDirectory(dir=build)
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()
        self.home = self.base / "my sdk"
        self.platform = self.home / "platforms/android-35"
        self.tools = self.home / "build-tools/35.0.0"
        (self.platform / "data/res").mkdir(parents=True)
        (self.tools / "lib").mkdir(parents=True)
        (self.platform / "source.properties").write_bytes(b"Pkg.Revision=2\nAndroidVersion.ApiLevel=35\n")
        (self.tools / "source.properties").write_bytes(b"Pkg.Revision=35.0.0\n#Pkg.Revision=35.0.0 rc4\n")
        for name in ("android.jar", "core-for-system-modules.jar", "framework.aidl", "data/res/icon"):
            (self.platform / name).write_bytes(name.encode())
        for name in ("aapt2", "apksigner", "lib/apksigner.jar", "core-lambda-stubs.jar"):
            (self.tools / name).write_bytes(name.encode())
        for name in ("aapt2", "apksigner"):
            (self.tools / name).chmod(0o755)
        self.data = sdk.inventory(self.home)
        self.pin = hashlib.sha256(self.data).hexdigest()

    def test_same_packages_in_a_different_location(self):
        manifest = json.loads(self.data)
        self.assertEqual(manifest["packages"], {sdk.PLATFORM: "2", sdk.TOOLS: "35.0.0"})
        self.assertEqual(manifest["files"][sdk.TOOLS + "/lib/apksigner.jar"],
                         hashlib.sha256(b"lib/apksigner.jar").hexdigest())
        self.assertEqual(manifest["executables"], [sdk.TOOLS + "/" + n for n in ("aapt2", "apksigner")])
        other = self.base / "copy"
        shutil.copytree(self.home, other)
        (other / "platforms/android-36").mkdir()
        (other / "build-tools/36.0.0").mkdir()
        os.utime(other / sdk.PLATFORM / "android.jar", (1, 1))
        self.assertEqual(sdk.inventory(other), self.data)
        sdk.verify(other, self.pin)
        for digest in ("", self.pin.upper(), self.pin + "\n", "0" * 64):
            with self.subTest(digest=digest), self.assertRaises(ValueError):
                sdk.verify(other, digest)

    def test_changed_missing_and_extra_entries(self):
        for name in (self.tools / "aapt2", self.tools / "lib/apksigner.jar",
                     self.platform / "android.jar", self.platform / "data/res/icon"):
            with self.subTest(path=name):
                original = name.read_bytes()
                mode = name.stat().st_mode
                name.write_bytes(b"X" + original[1:])
                with self.assertRaises(ValueError):
                    sdk.verify(self.home, self.pin)
                name.unlink()
                with self.assertRaises(ValueError):
                    sdk.verify(self.home, self.pin)
                name.write_bytes(original)
                name.chmod(mode)
        extra = self.tools / "lib/extra"
        extra.write_bytes(b"")
        with self.assertRaises(ValueError):
            sdk.verify(self.home, self.pin)
        extra.unlink()
        extra.mkdir()
        with self.assertRaises(ValueError):
            sdk.verify(self.home, self.pin)
        extra.rmdir()
        (self.tools / "lib/apksigner.jar").chmod(0o755)
        with self.assertRaises(ValueError):
            sdk.verify(self.home, self.pin)

    def test_wrong_package_and_unusable_tool(self):
        for path, data in (
            (self.tools, b"Pkg.Revision=35.0.1\n"),
            (self.platform, b"Pkg.Revision=2\nAndroidVersion.ApiLevel=34\n"),
            (self.platform, b"Pkg.Revision=2\nPkg.Revision=3\nAndroidVersion.ApiLevel=35\n"),
        ):
            props = path / "source.properties"
            original = props.read_bytes()
            props.write_bytes(data)
            with self.assertRaises(ValueError):
                sdk.inventory(self.home)
            props.write_bytes(original)
        (self.tools / "apksigner").chmod(0o644)
        with self.assertRaises(ValueError):
            sdk.inventory(self.home)

    def test_no_redirects_or_special_entries(self):
        path = self.tools / "added"
        for create in (lambda: path.symlink_to(self.platform),
                       lambda: path.symlink_to(self.platform / "android.jar"),
                       lambda: os.link(self.platform / "android.jar", path),
                       lambda: os.mkfifo(path)):
            create()
            with self.assertRaises(ValueError):
                sdk.inventory(self.home)
            path.unlink()
        saved = self.base / "platforms"
        self.platform.parent.rename(saved)
        self.platform.parent.symlink_to(saved)
        with self.assertRaises(ValueError):
            sdk.inventory(self.home)

    def test_build_targets_check_the_selected_sdk_before_gradle(self):
        # A miniature checkout keeps this test independent of a developer's
        # Android Studio settings and avoids acquiring Maven files or running Gradle.
        (self.base / "scripts").mkdir()
        for name in ("android_sdk.py", "kit_inventory.py", "kit_mirror.py"):
            shutil.copyfile(ROOT / "scripts" / name, self.base / "scripts" / name)
        shutil.copyfile(ROOT / "Makefile", self.base / "Makefile")
        env = dict(PATH=os.environ["PATH"], ANDROID_HOME=str(self.home), SAFEVOTE_ANDROID_SDK_SHA256=self.pin)

        def run(*args):
            return subprocess.run(args, cwd=self.base, env=env, capture_output=True)

        result = run(sys.executable, "-IB", "scripts/android_sdk.py", "inventory")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, self.data)
        result = run("make", "android-sdk-check")
        self.assertEqual(result.returncode, 0, result.stderr)
        env["ANDROID_SDK_ROOT"] = str(self.base)
        self.assertIn(b"ANDROID_SDK_ROOT disagrees", run("make", "android-sdk-check").stderr)
        del env["ANDROID_SDK_ROOT"]
        local = self.base / "ui/kotlin/local.properties"
        local.parent.mkdir(parents=True)
        local.write_text("sdk.dir=/some/other/sdk\n")
        self.assertIn(b"local.properties", run("make", "android-sdk-check").stderr)
        local.unlink()
        (self.platform / "android.jar").write_bytes(b"altered")
        for target in ("android-apk", "android-unsigned-apk"):
            result = run("make", "-o", "android-deps", target, "GRADLE=must-never-run")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(b"differs from the approved digest", result.stderr)
            self.assertNotIn(b"must-never-run", result.stderr)


if __name__ == "__main__":
    unittest.main()
