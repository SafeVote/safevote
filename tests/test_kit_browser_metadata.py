"""Retained Playwright package identity and browser revision checks."""
import base64
import hashlib
import io
import json
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from kit_browser_metadata import revisions


class BrowserMetadataTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.source = Path(tmp.name) / "source"
        (self.source / "tests").mkdir(parents=True)
        self.kit = Path(tmp.name) / "kit"
        (self.kit / "npm").mkdir(parents=True)
        self.package = {"name": "playwright-core", "version": "1.65.2"}
        self.browsers = [
            {"name": "chromium-headless-shell", "revision": "1255", "browserVersion": "159.0.8154.6"},
            {"name": "webkit", "revision": "2388", "browserVersion": "27.2",
             "revisionOverrides": {"mac14-arm64": "2251"}},
            {"name": "ffmpeg", "revision": "1013"}]

    def install(self, duplicate=False):
        tarball = io.BytesIO()
        with tarfile.open(fileobj=tarball, mode="w:gz") as tar:
            metadata = [("package.json", self.package), ("browsers.json", {"browsers": self.browsers})]
            for name, value in metadata + (metadata[-1:] if duplicate else []):
                data = json.dumps(value).encode()
                item = tarfile.TarInfo("package/" + name)
                item.size = len(data)
                tar.addfile(item, io.BytesIO(data))
        data = tarball.getvalue()
        digest = hashlib.sha512(data).digest()
        archive = self.kit / "npm" / (digest.hex() + ".tgz")
        archive.write_bytes(data)
        declared = {"devDependencies": {"playwright-core": "1.65.2"}}
        self.lock = {"lockfileVersion": 3, "packages": {"": declared, "node_modules/playwright-core": {
            "version": "1.65.2", "resolved": "https://registry.npmjs.org/playwright-core/-/playwright-core-1.65.2.tgz",
            "integrity": "sha512-" + base64.b64encode(digest).decode()}}}
        (self.source / "tests/package.json").write_text(json.dumps(declared))
        self.lock_path = self.source / "tests/package-lock.json"
        self.lock_path.write_text(json.dumps(self.lock))
        return archive

    def read(self, platform="mac26-arm64"):
        return revisions(self.source, self.kit, platform)

    def test_two_selected_browsers_and_unrelated_override(self):
        self.install()
        expected = {"chromium-headless-shell": ("1255", "159.0.8154.6"), "webkit": ("2388", "27.2")}
        for platform in ("mac26-arm64", "ubuntu24.04-x64"):
            self.assertEqual(self.read(platform), expected)
        with self.assertRaisesRegex(ValueError, "Unsupported Playwright host"):
            self.read("mac14-arm64")

    def test_every_selected_engine_rejects_a_target_override(self):
        for row, platform in zip(self.browsers, ("mac26-arm64", "ubuntu24.04-x64")):
            overrides = row.setdefault("revisionOverrides", {})
            overrides[platform] = row["revision"]
            self.install()
            with self.subTest(engine=row["name"], platform=platform), self.assertRaisesRegex(ValueError, "override"):
                self.read(platform)
            del overrides[platform]

    def test_lock_and_archive_substitution(self):
        archive = self.install()
        archive.write_bytes(archive.read_bytes() + b"extra")
        with self.assertRaisesRegex(ValueError, "integrity"):
            self.read()
        self.package["version"] = "1.66.0"
        self.install()
        with self.assertRaisesRegex(ValueError, "identity"):
            self.read()
        self.lock["packages"][""]["devDependencies"]["playwright-core"] = "1.66.0"
        self.lock_path.write_text(json.dumps(self.lock))
        with self.assertRaisesRegex(ValueError, "mismatch"):
            self.read()

    def test_invalid_and_ambiguous_metadata(self):
        rows = self.browsers
        for label, changed in [
            ("missing", rows[1:]), ("duplicate", rows + [rows[0]]),
            ("revision", [dict(rows[0], revision="1/../2"), *rows[1:]]),
            ("version", [dict(rows[0], browserVersion=None), *rows[1:]])]:
            self.browsers = changed
            self.install()
            with self.subTest(label=label), self.assertRaises(ValueError):
                self.read()
        self.browsers = rows
        self.install(duplicate=True)
        with self.assertRaisesRegex(ValueError, "duplicate"):
            self.read()


if __name__ == "__main__":
    unittest.main()
