"""Test native Veil inputs and execute the offline Lake adapter with small fixtures."""

import hashlib
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import kit_veil_downloads as native


class DownloadTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.kit = self.root / "kit"
        self.work = self.root / "work with spaces ' $HOME"
        self.work.mkdir()
        (self.kit / "veil").mkdir(parents=True)
        self.pin = self.root / "scripts/kit_veil_downloads.sha256"
        self.pin.parent.mkdir()
        (self.root / "third_party").mkdir()
        self.pins = native._releases(ROOT)
        self.files = self.kit / "veil-downloads"
        self.stage = self.work / "veil-downloads"
        self.sources = {}
        self.commands = []
        with self.pin.open("w") as pin:
            for name, (url, _, package) in self.pins.items():
                data = name.encode()
                print(hashlib.sha256(data).hexdigest(), url, sep="  ", file=pin)
                source = (self.root if package else self.root / "third_party") / name
                source.write_bytes(data)
                self.sources[name] = source
                if package:
                    output = self.work / "veil/.lake/packages" / package / name
                    output.parent.mkdir(parents=True)
                    self.commands.append([str(self.stage / "curl"), "-s", "-S", "-f",
                                          "-o", str(output), "-L", url])
        env = patch.dict(os.environ, SAFEVOTE_KIT_DOWNLOADS=str(self.root))
        env.start()
        self.addCleanup(env.stop)

    def test_platforms(self):
        for host, upstream in (("Darwin", "macOS"), ("Linux", "Linux")):
            solver = "macos-big-sur" if host == "Darwin" else "ubuntu-latest-4.12.x"
            for arch in ("x86_64", "arm64", "aarch64"):
                with patch("platform.system", return_value=host), patch("platform.machine", return_value=arch):
                    target = "x86_64" if arch == "x86_64" else "arm64"
                    pins = native._releases(ROOT)
                    self.assertEqual(set(pins), {f"cvc5-{upstream}-{target}-static.zip",
                                                f"zipperposition-bin-{solver}.exe.zip",
                                                "Zipperposition-LICENSE"})
                    for url, digest, _ in pins.values():
                        self.assertRegex(digest, "^[0-9a-f]{64}$")
                        self.assertTrue(url.startswith("https://"))
        with patch("platform.machine", return_value="riscv64"), self.assertRaises(ValueError):
            native._releases(ROOT)

    def test_no_veil(self):
        (self.kit / "veil").rmdir()
        self.pin.unlink()
        native.acquire(self.root, self.kit)
        native.verify(self.root, self.kit)
        self.assertEqual(native.prepare(self.root, self.kit, self.work), {})
        self.assertFalse(self.stage.exists())
        self.files.mkdir()
        with self.assertRaises(ValueError):
            native.verify(self.root, self.kit)

    def test_pins_and_cache(self):
        pin = self.pin.read_text()
        for bad in ("", pin + pin, pin.replace(".zip", ".other")):
            self.pin.write_text(bad)
            with self.assertRaises(ValueError):
                native.acquire(self.root, self.kit)
        self.pin.write_text(pin)
        self.sources[next(iter(self.pins))].write_bytes(b"wrong")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            native.acquire(self.root, self.kit)

    def test_exact_kit(self):
        native.acquire(self.root, self.kit)
        native.verify(self.root, self.kit)
        other = self.files / "other-host.zip"
        other.write_bytes(b"extra")
        with self.assertRaises(ValueError):
            native.verify(self.root, self.kit)
        other.unlink()
        for name, source in self.sources.items():
            copy = self.files / name
            copy.unlink()
            with self.assertRaises(ValueError):
                native.verify(self.root, self.kit)
            copy.symlink_to(source)
            with self.assertRaises(ValueError):
                native.verify(self.root, self.kit)
            copy.unlink()
            copy.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                native.verify(self.root, self.kit)
            copy.write_bytes(source.read_bytes())
        (self.files / "Zipperposition-LICENSE").write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            native.prepare(self.root, self.kit, self.work)

    def prepare(self):
        native.acquire(self.root, self.kit)
        prior = os.environ.get("CURL")
        tools = native.prepare(self.root, self.kit, self.work)
        self.assertEqual(os.environ.get("CURL"), prior)
        self.assertEqual(tools, {"CURL": str(self.stage / "curl")})
        for name in self.pins:
            path = self.stage / name
            self.assertFalse(path.samefile(self.files / name))
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            self.assertEqual(path.read_bytes(), name.encode())
            (self.files / name).unlink()
            self.sources[name].unlink()

    def invoke(self, command, success=False):
        result = subprocess.run(command, cwd=self.work / "veil", capture_output=True,
                                env={"PATH": os.environ["PATH"]}, timeout=10)
        self.assertEqual(result.returncode == 0, success, result.stderr)
        self.assertEqual(result.stdout, b"")

    def test_exact_requests(self):
        self.prepare()
        for index, command in enumerate(self.commands):
            output = Path(command[5])
            other = self.commands[1 - index]
            for arg, value in ((1, "--silent"), (4, "-O"), (5, str(self.root / "outside")),
                               (5, str(output.parent) + "/../" + output.parent.name + "/" + output.name),
                               (6, "--location"), (7, command[7] + "?modified"), (7, other[7])):
                changed = command.copy()
                changed[arg] = value
                self.invoke(changed)
            self.invoke(command + ["-H", "extra"])
            self.invoke(command[:-1])
            self.assertFalse(output.exists())
            self.assertFalse((self.root / "outside").exists())
            self.invoke(command, success=True)
            self.assertEqual(output.read_bytes(), output.name.encode())
            self.invoke(command)  # Never overwrite a pre-existing path.

    def test_changed_copy_and_redirected_output(self):
        self.prepare()
        outside = self.work / "outside"
        outside.mkdir()
        for command in self.commands:
            output = Path(command[5])
            copy = self.stage / output.name
            copy.write_bytes(b"!" * len(output.name))
            self.invoke(command)
            self.assertFalse(output.exists())
            copy.write_bytes(output.name.encode())
            output.symlink_to(outside / output.name)
            self.invoke(command)
            output.unlink()
            output.parent.rmdir()
            output.parent.symlink_to(outside, target_is_directory=True)
            self.invoke(command)
            self.assertEqual(list(outside.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
