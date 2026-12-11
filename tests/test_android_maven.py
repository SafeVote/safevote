"""Exercise Android's pinned Maven inputs without an SDK, Gradle or network."""

from email.message import Message
import hashlib
import io
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.response import addinfourl

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import android_maven as maven


GOOGLE = "https://dl.google.com/dl/android/maven2/"
CENTRAL = "https://repo.maven.apache.org/maven2/"
MIRROR = "https://maven-central.storage-download.googleapis.com/maven2/"
POM = "com/example/plugin/1/plugin-1.pom"
JAR = "org/example/library/2/library-2.jar"
FILES = {POM: b"<project/>\n", JAR: b"\x00library\xff"}
PINS = {origin + name: hashlib.sha256(FILES[name]).hexdigest()
        for origin, name in ((GOOGLE, POM), (CENTRAL, JAR))}
LINES = [f"{digest}  {url}\n" for url, digest in sorted(PINS.items())]
REFUSAL = (ValueError, OSError)


class AndroidMavenTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()
        self.source = self.base / "verified inputs"
        self.target = self.base / "gradle repo"
        self.pins = self.base / "pins"
        self.pins.write_bytes("".join(LINES).encode())
        for stub in (patch.object(maven, "MANIFEST", self.pins),
                     patch("socket.getaddrinfo", side_effect=AssertionError("unexpected network"))):
            stub.start()
            self.addCleanup(stub.stop)

    def test_canonical_pins_only(self):
        self.assertEqual(maven.manifest(), PINS)
        first, second = LINES
        # Distinct origins and case variants cannot claim the same local file.
        for bad in ("", first.rstrip(), second + first, first + first,
                    first[:64].upper() + first[64:], first.replace("  ", " "),
                    second.replace(CENTRAL, MIRROR), first.replace("https:", "http:"),
                    first.replace("google.com/", "google.com.invalid/"),
                    first + second.replace(JAR, POM), first + second.replace(JAR, POM.upper()),
                    second + "unlisted\n"):
            with self.subTest(line=bad), self.assertRaises(ValueError):
                self.pins.write_bytes(bad.encode())
                maven.manifest()
        for path in ("../" + JAR, "/" + JAR, "./" + JAR, JAR.replace("/", "//", 1),
                     JAR.replace("/", "\\", 1), "%2e%2e/" + JAR, JAR + "?q=1", JAR + "#x"):
            with self.subTest(path=path), self.assertRaises(ValueError):
                self.pins.write_bytes(second.replace(JAR, path).encode())
                maven.manifest()

    def populate(self):
        for name, body in FILES.items():
            path = self.source / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(body)

    def test_independent_copy(self):
        self.populate()
        maven.verify(self.source)
        maven.stage(self.source, self.target)
        for name, data in FILES.items():
            saved = self.target / name
            self.assertEqual(saved.read_bytes(), data)
            self.assertFalse(saved.samefile(self.source / name))
            self.assertEqual(saved.stat().st_mode & 0o777, 0o600)
        for directory in (self.target, *(p for p in self.target.rglob("*") if p.is_dir())):
            self.assertEqual(directory.stat().st_mode & 0o777, 0o700)
        shutil.rmtree(self.source)
        maven.verify(self.target)

    def test_exact_regular_tree(self):
        for label, change in (
            ("changed", lambda p: p.write_bytes(b"x" * len(FILES[JAR]))),
            ("missing", lambda p: p.unlink()),
            ("extra", lambda p: p.with_suffix(".module").touch()),
            ("extra directory", lambda p: (p.parent / "empty").mkdir()),
            ("symlink", lambda p: (p.unlink(), p.symlink_to(self.base / "same"))),
            ("hardlink", lambda p: os.link(p, self.base / "alias")),
            ("pipe", lambda p: (p.unlink(), os.mkfifo(p))),
            ("directory link", lambda p: (p.parent.rename(self.base / "moved"),
                                          p.parent.symlink_to(self.base / "moved"))),
        ):
            with self.subTest(label=label):
                self.populate()
                (self.base / "same").write_bytes(FILES[JAR])
                change(self.source / JAR)
                with self.assertRaises(REFUSAL):
                    maven.verify(self.source)
                with self.assertRaises(REFUSAL):
                    maven.stage(self.source, self.target)
                self.assertFalse(self.target.exists())
                shutil.rmtree(self.source)

    def test_interrupted_or_corrupted_copy_is_not_published(self):
        self.populate()
        digest = maven._digest

        def interrupt(source, output):
            output.write(source.read(1))
            raise OSError("interrupted copy")

        def corrupt(source, output=None):
            expected = digest(source, output)
            if output is not None:
                output.write(b"damaged in transit")
            return expected

        for fault in (interrupt, corrupt):
            with self.subTest(fault=fault.__name__):
                with patch.object(maven, "_digest", fault), self.assertRaises(REFUSAL):
                    maven.stage(self.source, self.target)
                self.assertEqual(set(self.base.iterdir()), {self.pins, self.source})
                maven.verify(self.source)

    def test_refuse_existing_and_nested_destinations(self):
        self.populate()
        self.target.mkdir()
        alias = self.base / "root link"
        alias.symlink_to(self.source)
        with self.assertRaises(REFUSAL):
            maven.verify(alias)
        for target in (self.target, self.source, self.source / "nested", alias):
            with self.subTest(path=target), self.assertRaises(REFUSAL):
                maven.stage(self.source, target)
        self.assertTrue(alias.is_symlink())
        self.assertEqual(list(self.target.iterdir()), [])
        maven.verify(self.source)

    def test_concurrent_destination_is_not_replaced(self):
        self.populate()
        publish = maven.kit_mirror._publish

        def another_writer(*args):
            # A plain rename would replace this newly created empty directory.
            self.target.mkdir()
            publish(*args)

        with patch.object(maven.kit_mirror, "_publish", another_writer), self.assertRaises(FileExistsError):
            maven.stage(self.source, self.target)
        self.assertEqual(list(self.target.iterdir()), [])
        self.assertEqual(set(self.base.iterdir()), {self.source, self.pins, self.target})

    def fetch(self, replies):
        # Mock only the HTTPS transport. Keep the downloader, redirect policy,
        # hash comparison and atomic directory publication in the exercised path.
        calls = []

        def respond(request):
            url = request.full_url
            calls.append(url)
            self.assertFalse(self.target.exists())
            value = replies[url]
            if isinstance(value, Exception):
                raise value
            headers = Message()
            code, body = (200, value) if isinstance(value, bytes) else (value, b"")
            if code == 302:
                headers["Location"] = "https://unexpected.invalid/"
            response = addinfourl(io.BytesIO(body), headers, url, code)
            response.msg = "mock reply"
            return response

        with patch("urllib.request.HTTPSHandler.https_open", side_effect=respond):
            maven.fetch(self.target)
        return calls

    def test_google_direct_and_central_mirror(self):
        replies = {GOOGLE + POM: FILES[POM], MIRROR + JAR: FILES[JAR]}
        self.assertCountEqual(self.fetch(replies), replies)
        maven.verify(self.target)
        with self.assertRaises(REFUSAL):
            self.fetch(replies)
        maven.verify(self.target)

    def test_mirror_http_failure_allows_pinned_central_only(self):
        replies = {GOOGLE + POM: FILES[POM], MIRROR + JAR: 429, CENTRAL + JAR: FILES[JAR]}
        calls = self.fetch(replies)
        self.assertCountEqual(calls, replies)
        self.assertLess(calls.index(MIRROR + JAR), calls.index(CENTRAL + JAR))
        maven.verify(self.target)

    def test_failures_leave_no_repository_or_temporary_files(self):
        # No fallback handler exists in the mock for a bad digest, redirect
        # or transport interruption. A mistaken retry fails the test.
        for replies in (
            {MIRROR + JAR: b"not the pinned jar"},
            {MIRROR + JAR: 302},
            {MIRROR + JAR: 206},
            {MIRROR + JAR: TimeoutError("interrupted")},
            {MIRROR + JAR: 503, CENTRAL + JAR: b"also corrupt"},
            {MIRROR + JAR: 404, CENTRAL + JAR: 429},
            {GOOGLE + POM: 429, MIRROR + JAR: FILES[JAR]},
        ):
            with self.subTest(urls=replies):
                with self.assertRaises(REFUSAL):
                    self.fetch({GOOGLE + POM: FILES[POM], **replies})
                self.assertEqual(list(self.base.iterdir()), [self.pins])

    def test_same_size_limit_on_acquisition_and_offline_reuse(self):
        self.populate()
        with patch.object(maven, "MAX_BYTES", max(map(len, FILES.values())) - 1):
            with self.assertRaises(ValueError):
                self.fetch({GOOGLE + POM: FILES[POM], MIRROR + JAR: FILES[JAR]})
            with self.assertRaises(ValueError):
                maven.verify(self.source)
            with self.assertRaises(ValueError):
                maven.stage(self.source, self.target)
        self.assertEqual(set(self.base.iterdir()), {self.pins, self.source})


class CheckedInPins(unittest.TestCase):
    def test_repository_manifest(self):
        pins = maven.manifest()
        self.assertTrue(any(url.startswith(GOOGLE + "com/android/tools/build/gradle/")
                            and url.endswith(".jar") for url in pins))
        self.assertTrue(any(url.startswith(CENTRAL + "org/jetbrains/kotlin/kotlin-gradle-plugin/")
                            and url.endswith(".jar") for url in pins))
        self.assertTrue(any(url.startswith(GOOGLE + "com/android/tools/lint/lint-gradle/")
                            and url.endswith(".jar") for url in pins))
        self.assertTrue(all(url.startswith((GOOGLE, CENTRAL)) for url in pins))


if __name__ == "__main__":
    unittest.main()
