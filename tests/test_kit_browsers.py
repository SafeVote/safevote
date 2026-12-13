"""Offline browser-kit integration with small, executable-mode ZIP fixtures."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import sys
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import kit_browsers as browsers


def engine_archive(path, executable, content):
    with ZipFile(path, "w") as archive:
        for member, mode, data in ((executable, 0o755, content),
                                   ("resources/fixture.txt", 0o644, b"resource\n")):
            item = ZipInfo(member)
            item.create_system = 3
            item.external_attr = (stat.S_IFREG | mode) << 16
            archive.writestr(item, data, compress_type=ZIP_DEFLATED)
    return hashlib.sha256(path.read_bytes()).hexdigest()


class BrowserKitTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = self.root / "source"
        self.kit = self.root / "kit"
        self.cache = self.root / "downloads"
        self.installed = self.root / "browser home"
        for directory in (self.source, self.kit, self.cache):
            directory.mkdir()
        self.host = "mac26-arm64"
        self.pins = {}
        self.packages = {}
        for host in ("mac26-arm64", "ubuntu24.04-x64"):
            self.pins[host] = {}
            self.packages[host] = {}
            directory = self.cache / host
            directory.mkdir()
            for name, revision, version, executable in (
                    ("chromium-headless-shell", "1255", "149.0", "bin/headless_shell"),
                    ("webkit", "2388", "26.0", "pw_run.sh")):
                filename = f"{name}-{host}.zip"
                content = f"synthetic {host} {name}\n".encode()
                digest = engine_archive(directory / filename, executable, content)
                self.pins[host][name] = browsers.Pin(
                    revision, version, f"https://fixture.invalid/{filename}", digest, executable)
                self.packages[host][name] = (revision, version)

        (self.source / "tests").mkdir()
        shutil.copyfile(ROOT / "tests/package-lock.json", self.source / "tests/package-lock.json")
        (self.source / "scripts").mkdir()
        self.pin_file = self.source / "scripts/kit_browser_pins.json"
        self.write_pins()

        def revisions(source, kit, host):
            self.assertEqual((source, kit), (self.source, self.kit))
            return self.packages[host]

        for guard in (patch.object(browsers, "PINS", self.pins),
                      patch.object(browsers, "platform_id", side_effect=lambda: self.host),
                      patch.object(browsers, "revisions", side_effect=revisions),
                      patch.dict(os.environ), patch("subprocess.Popen", side_effect=AssertionError("external command")),
                      patch("socket.getaddrinfo", side_effect=AssertionError("network"))):
            guard.start()
            self.addCleanup(guard.stop)
        self.use(self.host)

    def write_pins(self):
        self.pin_file.write_text(json.dumps({
            host: {name: pin._asdict() for name, pin in values.items()}
            for host, values in self.pins.items()
        }))

    def use(self, host):
        self.host = host
        os.environ["SAFEVOTE_KIT_BROWSERS"] = str(self.cache / host)

    def archive_name(self, name):
        return self.pins[self.host][name].filename

    def test_offline_restore(self):
        for host in self.pins:
            with self.subTest(host=host):
                self.use(host)
                browsers.acquire(self.source, self.kit)
                shutil.rmtree(self.cache / host)
                browsers.verify(self.source, self.kit)
                self.assertEqual(browsers.prepare(self.source, self.kit, self.installed), self.installed)
                browsers.verify_tree(self.source, self.kit, self.installed)
                for name, dirname in (("chromium-headless-shell", "chromium_headless_shell-1255"),
                                      ("webkit", "webkit-2388")):
                    engine = self.installed / dirname
                    executable = engine / self.pins[host][name].executable
                    self.assertEqual(executable.read_bytes(), f"synthetic {host} {name}\n".encode())
                    self.assertTrue(os.access(executable, os.X_OK))
                    asset = engine / "resources/fixture.txt"
                    self.assertEqual(asset.read_bytes(), b"resource\n")
                    self.assertFalse(os.access(asset, os.X_OK))
                shutil.rmtree(self.installed)
                shutil.rmtree(self.kit / "browsers")

    def test_optional_kit_without_archives(self):
        del os.environ["SAFEVOTE_KIT_BROWSERS"]
        browsers.acquire(self.source, self.kit)
        browsers.verify(self.source, self.kit)
        self.assertFalse((self.kit / "browsers").exists())
        with self.assertRaises((ValueError, OSError)):
            browsers.prepare(self.source, self.kit, self.installed)
        self.assertFalse(self.installed.exists())

    def test_acquire_requires_both_original_archives(self):
        path = self.cache / self.host / self.archive_name("webkit")
        original = path.read_bytes()
        path.unlink()
        for fault in ("missing", "wrong engine"):
            with self.subTest(fault=fault):
                if fault == "wrong engine":
                    path.write_bytes((path.parent / self.archive_name("chromium-headless-shell")).read_bytes())
                with self.assertRaises((ValueError, OSError)):
                    browsers.acquire(self.source, self.kit)
                self.assertEqual(list(self.kit.iterdir()), [])
        path.write_bytes(original)
        browsers.acquire(self.source, self.kit)

    def test_damaged_kit_fails_before_installation(self):
        browsers.acquire(self.source, self.kit)
        inputs = self.kit / "browsers"
        for name in (self.archive_name("webkit"), "index.json"):
            with self.subTest(name=name):
                path = inputs / name
                original = path.read_bytes()
                if name == "index.json":
                    data = json.loads(original)
                    data["unexpected"] = True
                    path.write_text(json.dumps(data))
                else:
                    path.write_bytes(original + b"x")
                with self.assertRaises((ValueError, OSError)):
                    browsers.verify(self.source, self.kit)
                with self.assertRaises((ValueError, OSError)):
                    browsers.prepare(self.source, self.kit, self.installed)
                self.assertFalse(self.installed.exists())
                path.write_bytes(original)

    def test_locked_browser_revision_and_version(self):
        browsers.acquire(self.source, self.kit)
        entries = self.packages[self.host]
        revision, version = entries["webkit"]
        for wrong in (("1", version), (revision, "0.0.0")):
            with self.subTest(expected=wrong):
                entries["webkit"] = wrong
                with self.assertRaises(ValueError):
                    browsers.verify(self.source, self.kit)
                with self.assertRaises(ValueError):
                    browsers.prepare(self.source, self.kit, self.installed)
                self.assertFalse(self.installed.exists())

    def test_archived_source_pins_are_bound(self):
        browsers.acquire(self.source, self.kit)
        profile = json.loads(self.pin_file.read_text())
        profile[self.host]["webkit"]["sha256"] = "0" * 64
        self.pin_file.write_text(json.dumps(profile))
        with self.assertRaises(ValueError):
            browsers.verify(self.source, self.kit)

    def test_archive_without_required_executable(self):
        # The archive digest and contents still agree: the selected launcher is
        # a regular resource, so it cannot be used as the browser executable.
        self.pins[self.host]["webkit"] = self.pins[self.host]["webkit"]._replace(
            executable="resources/fixture.txt")
        self.write_pins()
        browsers.acquire(self.source, self.kit)
        browsers.verify(self.source, self.kit)
        with self.assertRaisesRegex(ValueError, "executable"):
            browsers.prepare(self.source, self.kit, self.installed)
        self.assertFalse(self.installed.exists())

    def test_installed_executable_and_extra_files(self):
        browsers.acquire(self.source, self.kit)
        browsers.prepare(self.source, self.kit, self.installed)
        exe = self.installed / "webkit-2388" / self.pins[self.host]["webkit"].executable
        original = exe.read_bytes()
        for kind in ("executable bytes", "executable mode", "extra engine"):
            with self.subTest(kind=kind):
                if kind == "executable bytes":
                    exe.write_bytes(original.replace(b"synthetic", b"altered!!"))
                elif kind == "executable mode":
                    exe.chmod(0o644)
                else:
                    (self.installed / "extra").mkdir()
                with self.assertRaises((ValueError, OSError)):
                    browsers.verify_tree(self.source, self.kit, self.installed)
                exe.write_bytes(original)
                exe.chmod(0o755)
                if kind == "extra engine":
                    (self.installed / "extra").rmdir()
        browsers.verify_tree(self.source, self.kit, self.installed)

    def test_foreign_host_and_occupied_destination(self):
        browsers.acquire(self.source, self.kit)
        self.use("ubuntu24.04-x64")
        with self.assertRaises((ValueError, OSError)):
            browsers.prepare(self.source, self.kit, self.installed)
        self.assertFalse(self.installed.exists())
        self.use("mac26-arm64")
        self.installed.mkdir()
        sentinel = self.installed / "existing"
        sentinel.write_bytes(b"keep")
        with self.assertRaises((ValueError, OSError)):
            browsers.prepare(self.source, self.kit, self.installed)
        self.assertEqual(list(self.installed.iterdir()), [sentinel])
        self.assertEqual(sentinel.read_bytes(), b"keep")


if __name__ == "__main__":
    unittest.main()
