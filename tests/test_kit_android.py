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
POM = "org/example/sample/1/sample-1.pom"
PROJECT = (b"<project><groupId>org.example</groupId><artifactId>sample</artifactId>"
           b"<version>1</version></project>")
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
        (self.maven / POM).write_bytes(PROJECT)
        self.cache.mkdir()
        with ZipFile(self.cache / GRADLE, "w") as archive:
            archive.writestr("gradle-8.10.2/bin/gradle", b"must remain zipped")
        pins = self.source / "ui/kotlin"
        pins.mkdir(parents=True)
        self.gradle_pin = pins / "gradle.sha256"
        self.maven_pin = pins / "maven.sha256"
        self.gradle_pin.write_bytes(pin(self.cache / GRADLE, URL))
        self.pin_maven(self.maven)
        stack.enter_context(patch.dict(os.environ, {
            "SAFEVOTE_KIT_ANDROID_MAVEN": str(self.maven),
            "SAFEVOTE_KIT_DOWNLOADS": str(self.cache),
        }))
        stack.enter_context(patch("socket.getaddrinfo", side_effect=AssertionError("unexpected network")))
        stack.enter_context(patch("subprocess.run", side_effect=AssertionError("unexpected tool")))

    def pin_maven(self, repo):
        paths = sorted(p for p in repo.rglob("*") if p.is_file())
        self.maven_pin.write_bytes(b"".join(pin(p, CENTRAL + p.relative_to(repo).as_posix())
                                            for p in paths))

    def test_classifier_and_inherited_coordinates(self):
        (self.maven / POM).write_bytes(
            b'<project xmlns="http://maven.apache.org/POM/4.0.0"><parent>'
            b'<groupId>org.example</groupId><artifactId>parent</artifactId><version>1</version>'
            b'</parent><artifactId>sample</artifactId></project>')
        classifier = JAR.removesuffix(".jar") + "-gradle85.jar"
        (self.maven / classifier).write_bytes(b"variant")
        (self.maven / JAR).with_suffix(".module").write_bytes(b"{}")
        self.pin_maven(self.maven)
        android.acquire(self.source, self.kit)
        android.verify(self.source, self.kit)
        android.prepare(self.source, self.kit, self.work)
        self.assertEqual((self.staged / classifier).read_bytes(), b"variant")

    def test_inconsistent_coordinates_with_matching_pins(self):
        android.acquire(self.source, self.kit)
        repo = self.component / "maven"
        # A matching checksum alone cannot bind an artifact to its location.
        for name, data in (
            ("group", PROJECT.replace(b"org.example", b"elsewhere")),
            ("artifact", PROJECT.replace(b"sample", b"unrelated")),
            ("version", PROJECT.replace(b">1<", b">2<")),
            ("duplicate", PROJECT.replace(b"<project>", b"<project><version>1</version>")),
            ("missing", PROJECT.replace(b"<artifactId>sample</artifactId>", b"")),
            ("nested", PROJECT.replace(b">sample<", b">sample<extra/><")),
            ("wrong namespace", PROJECT.replace(b"<project>", b'<project xmlns="other">')),
            ("doctype", b'<!DOCTYPE project SYSTEM "https://example.invalid/unused">' + PROJECT),
            ("xml", b"<project>"),
            ("oversized", PROJECT + b" " * android.MAX_POM),
        ):
            with self.subTest(name=name):
                (repo / POM).write_bytes(data)
                self.pin_maven(repo)
                self.refused_before_staging()

    def test_collection_requires_the_correct_pom_and_artifact_name(self):
        jar, pom = self.maven / JAR, self.maven / POM
        for case in ("orphan jar", "orphan module", "wrong artifact", "wrong pom"):
            with self.subTest(case=case):
                path = jar
                if case == "orphan module":
                    path = jar.with_suffix(".module")
                elif case == "wrong artifact":
                    path = jar.with_name("another-1.jar")
                if case.startswith("orphan"):
                    pom.unlink()
                if case == "wrong pom":
                    pom.write_bytes(PROJECT.replace(b"sample", b"wrong"))
                if path != jar:
                    jar.rename(path)
                self.pin_maven(self.maven)
                with self.assertRaisesRegex(ValueError, "Maven"):
                    android.acquire(self.source, self.base / case)
                if path != jar:
                    path.rename(jar)
                pom.write_bytes(PROJECT)

    def test_group_uses_one_directory_per_component(self):
        (self.maven / "org/example").rename(self.maven / "org.example")
        (self.maven / "org").rmdir()
        self.pin_maven(self.maven)
        with self.assertRaisesRegex(ValueError, "Maven group path"):
            android.acquire(self.source, self.kit)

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
            relative = url.removeprefix(android.android_maven.MIRROR)
            self.assertIn(relative, (JAR, POM))
            shutil.copyfile(self.maven / relative, path)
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
            self.assertEqual(fetch.call_count, 2)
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
