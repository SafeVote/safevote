"""Use tiny source pins and private fixtures. Never run Gradle or access a registry."""
from contextlib import ExitStack
import hashlib
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import kit_android as android

GRADLE = "gradle-8.10.2-bin.zip"
URL = "https://services.gradle.org/distributions/" + GRADLE
JAR = "org/example/sample/1/sample-1.jar"
CENTRAL = "https://repo.maven.apache.org/maven2/"
REFUSAL = (OSError, ValueError)


def pin(path, url):
    return (hashlib.sha256(path.read_bytes()).hexdigest() + "  " + url + "\n").encode()


class AndroidKitTests(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.base = Path(stack.enter_context(tempfile.TemporaryDirectory())).resolve()
        self.work = self.base / "build output"
        self.source = self.work / "source"
        self.staged = self.source / "build/android-maven"
        self.kit = self.base / "kit"
        self.kit.mkdir()
        self.component = self.kit / "android"
        self.gradle = self.component / GRADLE
        self.jar = self.component / "maven" / JAR
        self.cache = self.base / "downloads"
        self.maven = self.base / "offline Maven"
        (self.maven / JAR).parent.mkdir(parents=True)
        (self.maven / JAR).write_bytes(b"synthetic Maven bytes")
        self.cache.mkdir()
        with ZipFile(self.cache / GRADLE, "w") as archive:
            archive.writestr("gradle-8.10.2/bin/gradle", b"must remain zipped")
        pins = self.source / "ui/kotlin"
        pins.mkdir(parents=True)
        self.gradle_pin = pins / "gradle.sha256"
        self.maven_pin = pins / "maven.sha256"
        self.gradle_pin.write_bytes(pin(self.cache / GRADLE, URL))
        self.maven_pin.write_bytes(pin(self.maven / JAR, CENTRAL + JAR))
        stack.enter_context(patch.dict(os.environ, {
            "SAFEVOTE_KIT_ANDROID_MAVEN": str(self.maven),
            "SAFEVOTE_KIT_DOWNLOADS": str(self.cache),
        }))
        stack.enter_context(patch("socket.getaddrinfo", side_effect=AssertionError("unexpected network")))
        stack.enter_context(patch("subprocess.run", side_effect=AssertionError("unexpected tool")))

    def test_offline_build_needs_no_original_cache(self):
        android.acquire(self.source, self.kit)
        self.assertFalse(self.jar.samefile(self.maven / JAR))
        self.assertFalse(self.gradle.samefile(self.cache / GRADLE))
        self.assertEqual(self.gradle.read_bytes(), (self.cache / GRADLE).read_bytes())
        shutil.rmtree(self.cache)
        shutil.rmtree(self.maven)
        android.verify(self.source, self.kit)
        self.assertEqual(android.prepare(self.source, self.kit, self.work), {})
        staged = self.staged / JAR
        self.assertEqual(staged.read_bytes(), self.jar.read_bytes())
        self.assertFalse(staged.samefile(self.jar))
        self.assertEqual(list(self.work.rglob("gradle")), [])
        staged.write_bytes(b"local edits")
        with self.assertRaises(REFUSAL):
            android.prepare(self.source, self.kit, self.work)
        self.assertEqual(staged.read_bytes(), b"local edits")
        android.verify(self.source, self.kit)

    def test_uncached_download_uses_archived_pins_and_https(self):
        def download(url, path):
            self.assertEqual(url, android.android_maven.MIRROR + JAR)
            shutil.copyfile(self.maven / JAR, path)
            return hashlib.sha256(path.read_bytes()).hexdigest()

        def curl(command, *, check):
            self.assertTrue(check)
            self.assertEqual(command[0], "curl")
            self.assertEqual(command[-1], URL)
            for flag in ("--proto", "--proto-redir"):
                self.assertEqual(command[command.index(flag) + 1], "=https")
            shutil.copyfile(self.cache / GRADLE, command[command.index("--output") + 1])

        with patch.dict(os.environ, {}, clear=True), \
                patch.object(android.android_maven, "download", side_effect=download) as fetch, \
                patch("subprocess.run", side_effect=curl) as transfer:
            android.acquire(self.source, self.kit)
            fetch.assert_called_once()
            transfer.assert_called_once()
            android.verify(self.source, self.kit)
            (self.cache / GRADLE).write_bytes(b"wrong reply")
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                android.acquire(self.source, self.base / "second kit")

    def test_bad_cache_never_falls_back_to_download(self):
        for path in (self.cache / GRADLE, self.maven / JAR):
            saved = path.read_bytes()
            for kind in ("missing", "corrupt", "link"):
                with self.subTest(path=path, kind=kind):
                    path.unlink()
                    if kind == "corrupt":
                        path.write_bytes(saved + b"trailing data")
                    elif kind == "link":
                        other = self.base / "same bytes"
                        other.write_bytes(saved)
                        path.symlink_to(other)
                    with self.assertRaises(REFUSAL):
                        android.acquire(self.source, self.kit)
                    if self.component.exists():
                        shutil.rmtree(self.component)
                    path.unlink(missing_ok=True)
                    path.write_bytes(saved)

    def refused_before_staging(self):
        with self.assertRaises(REFUSAL):
            android.verify(self.source, self.kit)
        with self.assertRaises(REFUSAL):
            android.prepare(self.source, self.kit, self.work)
        self.assertFalse(self.staged.exists())

    def test_no_missing_changed_linked_or_extra_kit_inputs(self):
        android.acquire(self.source, self.kit)
        for path in (self.gradle, self.jar):
            with self.subTest(path=path):
                backup = self.base / "saved"
                path.rename(backup)
                self.refused_before_staging()
                path.symlink_to(backup)
                self.refused_before_staging()
                path.unlink()
                path.write_bytes(backup.read_bytes() + b"x")
                self.refused_before_staging()
                backup.replace(path)
        for extra in (self.component / "stray", self.jar.with_suffix(".module")):
            extra.touch()
            self.refused_before_staging()
            extra.unlink()
        android.verify(self.source, self.kit)

    def test_archived_pins_control_both_inputs(self):
        android.acquire(self.source, self.kit)
        for path in (self.gradle_pin, self.maven_pin):
            original = path.read_bytes()
            for malformed in (original * 2, b"0" * 64 + original[64:],
                              original[:64] + b"  https://unrelated.invalid/archive.zip\n"):
                with self.subTest(path=path, content=malformed):
                    path.write_bytes(malformed)
                    self.refused_before_staging()
            path.write_bytes(original)
            copied = self.base / path.name
            path.rename(copied)
            path.symlink_to(copied)
            self.refused_before_staging()
            copied.replace(path)
        android.verify(self.source, self.kit)

    def test_checkout_gradle_origin(self):
        self.assertEqual(android.GRADLE_URL, URL)
        line = (ROOT / "ui/kotlin/gradle.sha256").read_bytes()
        self.assertRegex(line[:64], rb"^[0-9a-f]{64}$")
        self.assertEqual(line[64:], ("  " + URL + "\n").encode())


if __name__ == "__main__":
    unittest.main()
