"""Synthetic browser ZIPs, including WebKit-style links through Versions/Current."""
import os
from pathlib import Path
import stat
import sys
import tempfile
import unittest
from unittest.mock import patch
import warnings
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import kit_browser_zip as browser


def file(name, data=b"contents", mode=0o664):
    return name, data, stat.S_IFREG | mode


def link(name, target):
    return name, target.encode(), stat.S_IFLNK | 0o777


def directory(name):
    return name, b"", stat.S_IFDIR | 0o775


class BrowserZipTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.zip = Path(tmp.name) / "browser.zip"
        self.dest = Path(tmp.name) / "installed"
        self.entries = [
            link("Engine/Resources", "Versions/Current/Resources"),
            link("Engine/Versions/Current", "A"),
            link("Engine/Versions/A/Resources/Subapp", "../../../../App"),
            file("Engine/Versions/A/Resources/strings.txt"),
            file("App/browser", b"launch", 0o6775), directory("App/"),
            directory("empty/"),
        ]

    def pack(self, entries):
        with zipfile.ZipFile(self.zip, "w") as archive:
            for name, data, mode in entries:
                info = zipfile.ZipInfo(name)
                info.create_system = 3
                info.external_attr = mode << 16
                info.compress_type = zipfile.ZIP_DEFLATED
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore", UserWarning)  # Intentional duplicate fixtures.
                    archive.writestr(info, data)

    def install(self):
        self.pack(self.entries)
        browser.restore(self.zip, self.dest)

    def test_round_trip_preserves_links_and_normalizes_modes(self):
        self.install()
        browser.verify(self.zip, self.dest)
        self.assertEqual(os.readlink(self.dest / "Engine/Versions/Current"), "A")
        self.assertEqual((self.dest / "Engine/Resources/Subapp/browser").read_bytes(), b"launch")
        for path, mode in [("Engine", 0o755), ("App/browser", 0o755),
                           ("Engine/Versions/A/Resources/strings.txt", 0o644), ("empty", 0o755)]:
            self.assertEqual(stat.S_IMODE((self.dest / path).stat().st_mode), mode)

    def test_invalid_zip_does_not_create_destination(self):
        for extra in [
            [file("/abs")], [file("../outside")], [file("a//b")], [file("a/./b")],
            [file("a\\b")], [file("aux.txt")], [file("a:side")], [file("App/browser")],
            [file("app/a")], [file("Engine/Resources/unexpected")],
            [file("new/child"), link("new", "App")], [file("x/y"), file("x")],
            [link("absolute", "/abs")], [link("escape", "../outside")],
            [link("absent", "missing")], [link("a", "b"), link("b", "a")],
            [link("loop", "loop")], [link("App/self", ".")],
            [link("l0", "App"), *[link(f"l{i}", f"l{i - 1}") for i in range(1, 41)]],
            [link("toApp", "App"), link("escape", "toApp/../../outside")],
            [link("badwalk", "App/browser/../browser")], [file("ambiguous.")],
            [("special", b"", stat.S_IFIFO | 0o644)],
            [("notdir/", b"", stat.S_IFREG | 0o644)],
            [("dir/", b"contents", stat.S_IFDIR | 0o755)],
        ]:
            with self.subTest(extra=extra):
                self.pack([*self.entries, *extra])
                with self.assertRaises(ValueError):
                    browser.restore(self.zip, self.dest)
                self.assertFalse(self.dest.exists())

    def test_rejects_changed_bytes_permissions_target_and_inventory(self):
        self.install()
        target = self.dest / "App/browser"
        target.write_bytes(b"change")
        with self.assertRaises(ValueError):
            browser.verify(self.zip, self.dest)
        target.write_bytes(b"launch")
        target.chmod(0o644)
        with self.assertRaises(ValueError):
            browser.verify(self.zip, self.dest)
        target.chmod(0o755)
        current = self.dest / "Engine/Versions/Current"
        current.unlink()
        current.symlink_to("../../App")
        with self.assertRaises(ValueError):
            browser.verify(self.zip, self.dest)
        current.unlink()
        current.symlink_to("A")
        directory_path = self.dest / "empty"
        directory_path.chmod(0o700)
        with self.assertRaises(ValueError):
            browser.verify(self.zip, self.dest)
        directory_path.chmod(0o755)
        extra = self.dest / "more"
        extra.symlink_to(self.zip)
        with self.assertRaises(ValueError):
            browser.verify(self.zip, self.dest)
        extra.unlink()
        directory_path.rmdir()
        with self.assertRaises(ValueError):
            browser.verify(self.zip, self.dest)

    def test_rejects_existing_destination_and_tracks_write_errors(self):
        self.pack(self.entries)
        self.dest.symlink_to(self.zip.parent, target_is_directory=True)
        with self.assertRaises(FileExistsError):
            browser.restore(self.zip, self.dest)
        self.assertTrue(self.dest.is_symlink())
        self.dest.unlink()
        with patch.object(browser.shutil, "copyfileobj", side_effect=OSError("disk full")):
            with self.assertRaisesRegex(OSError, "disk full"):
                browser.restore(self.zip, self.dest)
        self.assertFalse(self.dest.exists())

    def test_bounds(self):
        self.pack(self.entries)
        for cap in ["MAX_ENTRIES", "MAX_TOTAL", "MAX_FILE", "MAX_ZIP"]:
            with self.subTest(cap=cap), patch.object(browser, cap, 1):
                with self.assertRaises(ValueError):
                    browser.restore(self.zip, self.dest)
                self.assertFalse(self.dest.exists())


if __name__ == "__main__":
    unittest.main()
