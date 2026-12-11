"""Exercise the unsigned APK comparison without a device, SDK or network."""

import hashlib
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
import warnings
import zipfile


CHECK = Path(__file__).with_name("check_android.py")
PAGE = b"offline test ballot"
ENTRIES = {
    "AndroidManifest.xml": b"test manifest",
    "classes.dex": b"test bytecode",
    "assets/index.html": PAGE,
    "META-INF/com/android/build/gradle/app-metadata.properties": b"test metadata",
}


def write(path, entries, method=zipfile.ZIP_STORED, comment=b""):
    with zipfile.ZipFile(path, "w") as apk:
        for name, data in entries:
            apk.writestr(zipfile.ZipInfo(name), data, compress_type=method)
        apk.comment = comment


class AndroidCompareTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.left = Path(folder.name) / "first build.apk"
        self.right = Path(folder.name) / "second build.apk"
        write(self.left, ENTRIES.items())

    def compare(self, problem=None):
        result = subprocess.run(
            [sys.executable, "-IB", CHECK, "--compare-unsigned", self.left, self.right],
            capture_output=True, text=True, timeout=10,
        )
        if problem is None:
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stderr, "")
            self.assertIn(hashlib.sha256(self.left.read_bytes()).hexdigest(), result.stdout)
        else:
            self.assertEqual(result.returncode, 1)
            self.assertEqual(result.stdout, "")
            self.assertNotIn("Traceback", result.stderr)
            self.assertIn(problem, result.stderr)
        return result.stderr

    def test_exact_archive(self):
        write(self.right, ENTRIES.items())
        self.compare()
        self.right.unlink()
        self.right.symlink_to(self.left)
        self.compare("two separate APK files")

    def test_entry_differences(self):
        changed = {**ENTRIES, "assets/index.html": b"different test page", "classes2.dex": b"more"}
        del changed["META-INF/com/android/build/gradle/app-metadata.properties"]
        write(self.right, changed.items())
        report = self.compare("Changed 'assets/index.html'")
        self.assertIn(hashlib.sha256(PAGE).hexdigest(), report)
        self.assertIn(hashlib.sha256(changed["assets/index.html"]).hexdigest(), report)
        self.assertIn("Only in left: 'META-INF/", report)
        self.assertIn("Only in right: 'classes2.dex'", report)
        self.assertNotIn(PAGE.decode(), report)

    def test_packaging_only_still_fails(self):
        write(self.right, reversed(list(ENTRIES.items())))
        self.compare("ZIP entry order")
        write(self.right, ENTRIES.items(), method=zipfile.ZIP_DEFLATED)
        self.assertIn("compress_type", self.compare("ZIP metadata 'classes.dex'"))
        write(self.right, ENTRIES.items(), comment=b"new comment")
        self.compare("Entry contents match but ZIP bytes differ")

    def test_signatures_are_never_removed(self):
        for signature in ("META-INF/CERT.SF", "META-INF/key.rsa", "META-INF/key.EC"):
            write(self.right, [*ENTRIES.items(), (signature, b"signature")])
            self.compare("expected an unsigned APK")
        # An ordinary entry ending in the block magic is still data.
        write(self.left, [*ENTRIES.items(), ("last", b"APK Sig Block 42")])
        shutil.copyfile(self.left, self.right)
        self.compare()
        # Simulate the separate APK v2/v3 block before the central directory.
        # This fixture has no archive comment, so the EOCD is the last 22 bytes.
        data = self.right.read_bytes()
        start = int.from_bytes(data[-6:-2], "little")
        size = (24).to_bytes(8, "little")
        block = size + size + b"APK Sig Block 42"
        offset = (start + len(block)).to_bytes(4, "little")
        self.right.write_bytes(data[:start] + block + data[start:-6] + offset + data[-2:])
        self.compare("APK signing block")

    def test_unusable_inputs_cannot_match_themselves(self):
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", UserWarning)
            write(self.left, [*ENTRIES.items(), ("classes.dex", b"shadow")])
        shutil.copyfile(self.left, self.right)
        self.compare("duplicate APK entry")
        write(self.left, [])
        shutil.copyfile(self.left, self.right)
        self.compare("missing or empty")
        write(self.left, ENTRIES.items())
        self.left.write_bytes(self.left.read_bytes().replace(PAGE, b"x" * len(PAGE)))
        shutil.copyfile(self.left, self.right)
        self.compare("CRC")
        self.right.write_bytes(b"not a zip")
        write(self.left, ENTRIES.items())
        self.compare("zip file")


if __name__ == "__main__":
    unittest.main()
