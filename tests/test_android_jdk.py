"""Offline tests of Android's separately approved host JDK installation."""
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
sys.path.insert(0, str(ROOT / "scripts"))
import android_jdk as jdk


class AndroidJdkTests(unittest.TestCase):
    def setUp(self):
        build = ROOT / "build"
        build.mkdir(exist_ok=True)
        temp = tempfile.TemporaryDirectory(dir=build)
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()
        self.home = self.base / "test jdk"
        self.system, self.arch = jdk.kit_inventory._host()
        self.make_tree(self.system, self.arch)
        self.env = dict(PATH=str(self.home / "bin") + os.pathsep + os.environ["PATH"],
                        JAVA_HOME=str(self.home))
        env = patch.dict(os.environ, self.env)
        env.start()
        self.addCleanup(env.stop)
        self.data = jdk.inventory(self.home)
        self.pin = hashlib.sha256(self.data).hexdigest()

    def make_tree(self, system, arch):
        self.home.mkdir()
        machine = {"arm64": "aarch64", "x86_64": "amd64"}[arch]
        (self.home / "release").write_text(
            'JAVA_VERSION="17.0.12"\nJAVA_RUNTIME_VERSION="17.0.12+7"\n'
            'IMPLEMENTOR="Test JDK"\nIMAGE_TYPE="JDK"\n'
            f'OS_NAME="{system}"\nOS_ARCH="{machine}"\n')
        jvm = "lib/server/libjvm." + ("dylib" if system == "Darwin" else "so")
        for name in (jvm, "lib/modules", "lib/security/cacerts", "jmods/java.base.jmod",
                     "jmods/jdk.compiler.jmod", "lib/src.zip", "conf/security/java.security",
                     "bin/java", "bin/javac", "bin/jar", "bin/jlink", "bin/jmod"):
            path = self.home / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(name)
            if name.startswith("bin/"):
                path.chmod(0o755)

    def test_relocation_and_content(self):
        copy = self.base / "other"
        shutil.copytree(self.home, copy)
        os.utime(copy / "lib/modules", (1, 1))
        self.assertEqual(self.data, jdk.inventory(copy))
        self.assertEqual(json.loads(self.data)["release"]["IMPLEMENTOR"], "Test JDK")
        jdk.verify(self.home, self.pin)
        for name in ("conf/security/java.security", "bin/java", "lib/modules"):
            path = self.home / name
            data = path.read_bytes()
            path.write_bytes(b"!" + data[1:])
            with self.assertRaisesRegex(ValueError, "differs"):
                jdk.verify(self.home, self.pin)
            path.write_bytes(data)
        extra = self.home / "extra"
        for create in (extra.mkdir, extra.touch):
            create()
            with self.assertRaisesRegex(ValueError, "differs"):
                jdk.verify(self.home, self.pin)
            if extra.is_dir():
                extra.rmdir()
            else:
                extra.unlink()
        (self.home / "lib/src.zip").chmod(0o755)
        with self.assertRaisesRegex(ValueError, "differs"):
            jdk.verify(self.home, self.pin)

    def test_identity_and_required_components(self):
        release = self.home / "release"
        valid = release.read_text()
        for data in (valid.replace("17.0", "21.0"), valid.replace('"JDK"', '"JRE"'),
                     valid.replace(self.system, "Other"), valid.replace("OS_ARCH=", "OTHER="),
                     valid + 'JAVA_VERSION="17.0.12"\n', valid.replace("+7", "9+7")):
            release.write_text(data)
            with self.assertRaises(ValueError):
                jdk.inventory(self.home)
        release.write_text(valid)
        (self.home / "bin/javac").chmod(0o644)
        with self.assertRaises(ValueError):
            jdk.inventory(self.home)
        (self.home / "bin/javac").chmod(0o755)
        module = self.home / "jmods/jdk.compiler.jmod"
        module.write_bytes(b"")
        with self.assertRaises(ValueError):
            jdk.inventory(self.home)
        module.unlink()
        with self.assertRaises(ValueError):
            jdk.inventory(self.home)

    def test_temurin_package_links(self):
        self.home = self.base / "temurin"
        self.make_tree("Linux", "x86_64")
        certs = self.base / "cacerts"
        certs.write_bytes(b"trusted")
        trust = self.home / "lib/security/cacerts"
        trust.unlink()
        trust.symlink_to(certs)
        (self.home / "src.zip").symlink_to("lib/src.zip")
        with patch.object(jdk.kit_inventory, "_host", return_value=("Linux", "x86_64")), \
                patch.object(jdk, "ADOPTIUM_CERTS", certs):
            original = jdk.inventory(self.home)
            data = json.loads(original)
            self.assertEqual(data["links"], {"src.zip": "lib/src.zip", "lib/security/cacerts": str(certs)})
            self.assertEqual(data["files"]["lib/src.zip"], data["files"]["src.zip"])
            self.assertEqual(data["files"]["lib/security/cacerts"], hashlib.sha256(b"trusted").hexdigest())
            certs.write_bytes(b"changed")
            self.assertNotEqual(original, jdk.inventory(self.home))
            certs.unlink()
            certs.symlink_to(self.home / "lib/modules")
            with self.assertRaises(ValueError):
                jdk.inventory(self.home)

    def test_refuse_other_redirects_and_special_files(self):
        extra = self.home / "extra"
        (self.home / "src.zip").symlink_to("lib/src.zip")
        for target in ("src.zip", "lib", "missing", "missing/../lib/modules",
                       "../test jdk/lib/modules", str(self.home / "lib/modules")):
            extra.symlink_to(target)
            with self.assertRaises(ValueError):
                jdk.inventory(self.home)
            extra.unlink()
        for create in (lambda: os.link(self.home / "lib/modules", extra), lambda: os.mkfifo(extra)):
            create()
            with self.assertRaises(ValueError):
                jdk.inventory(self.home)
            extra.unlink()

    def test_cli_requires_separate_approval_and_matching_java(self):
        def run(*args):
            return subprocess.run([sys.executable, "-IB", jdk.__file__, *args],
                                  env=self.env, capture_output=True)

        self.env["SAFEVOTE_ANDROID_JDK_SHA256"] = "0" * 64
        self.assertEqual(run("inventory").stdout, self.data)
        self.assertEqual(run("verify").returncode, 2)
        self.assertEqual(run("verify", self.pin).returncode, 0)
        for digest in ("", self.pin.upper(), "0" * 64, self.pin + "\n"):
            result = run("verify", digest)
            self.assertEqual(result.returncode, 1)
            self.assertEqual(result.stdout, b"")
        self.env["PATH"] = str(self.base)
        self.assertIn(b"JAVA_HOME/bin", run("verify", self.pin).stderr)
        other = self.home / "jre/sh/java"
        other.parent.mkdir(parents=True)
        shutil.copy(self.home / "bin/java", other)
        with self.assertRaisesRegex(ValueError, "alternate"):
            jdk.verify(self.home, hashlib.sha256(jdk.inventory(self.home)).hexdigest())


if __name__ == "__main__":
    unittest.main()
