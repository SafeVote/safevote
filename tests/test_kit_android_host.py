"""Exercise the optional mobile-kit profile without executing SDK or Java code."""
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
import kit_android_host as host
import kit_build


class AndroidHostProfileTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.source, self.kit, self.download = (self.root / n for n in ("source", "kit", "download"))
        (self.source / "scripts").mkdir(parents=True)
        self.kit.mkdir()
        self.download.mkdir()
        self.enter = patch.object(host.kit_inventory, "_host", return_value=("Darwin", "arm64"))
        self.enter.start()
        self.addCleanup(self.enter.stop)
        self.fixture()

    def fixture(self):
        pins = []
        for url in host._releases():
            file = self.download / Path(url).name
            data = url.encode()
            file.write_bytes(data)
            pins.append(f"{hashlib.sha256(data).hexdigest()}  {url}\n")
        (self.source / "scripts" / host._profile()[0]).write_text("".join(pins))


    def acquire(self):
        with patch.dict(os.environ, SAFEVOTE_KIT_ANDROID_HOST=str(self.download)):
            host.acquire(self.source, self.kit)

    def test_absent_and_verified_profiles(self):
        host.verify(self.source, self.kit)
        self.acquire()
        host.verify(self.source, self.kit)
        (self.kit / host.DIRECTORY / "extra.zip").touch()
        with self.assertRaisesRegex(ValueError, "archive set"):
            host.verify(self.source, self.kit)

    def test_linux_kit_uses_linux_jdk_and_tools_and_shared_platform(self):
        with patch.object(host.kit_inventory, "_host", return_value=("Linux", "x86_64")):
            self.fixture()
            self.acquire()
            host.verify(self.source, self.kit)
            names = {p.name for p in (self.kit / host.DIRECTORY).iterdir()}
            self.assertIn("build-tools_r35_linux.zip", names)
            self.assertIn("OpenJDK17U-jdk_x64_linux_hotspot_17.0.21.1_2.tar.gz.sig", names)
            self.assertIn(host.PLATFORM, names)
        with self.assertRaisesRegex(ValueError, "archive set"):
            host.verify(self.source, self.kit)

    def test_each_input_pinned_before_use(self):
        self.acquire()
        for url in host._releases():
            p = self.kit / host.DIRECTORY / Path(url).name
            original = p.read_bytes()
            with self.subTest(p=p.name):
                p.write_bytes(original + b"corrupt")
                with self.assertRaisesRegex(ValueError, "SHA-256"):
                    host.verify(self.source, self.kit)
                p.write_bytes(original)

    def test_host_and_redirect_refused(self):
        with patch.object(host.kit_inventory, "_host", return_value=("Linux", "arm64")):
            with self.assertRaisesRegex(ValueError, "macOS arm64"):
                self.acquire()
        (self.kit / host.DIRECTORY).rmdir()
        path = self.download / host.PLATFORM
        path.rename(self.download / "other")
        path.symlink_to(self.download / "other")
        with self.assertRaisesRegex(ValueError, "symlink"):
            self.acquire()

    def test_packaging_cannot_disappear_between_workers(self):
        selected = self.kit / host.DIRECTORY
        selected.mkdir()
        with patch.object(kit_build.subprocess, "run", side_effect=lambda *a, **k: selected.rmdir()), \
                patch.object(host, "run") as android:
            with self.assertRaisesRegex(ValueError, "profile changed"):
                kit_build.run(self.kit, "0" * 64, self.root / "out", False, False)
        android.assert_not_called()

    @unittest.skipUnless(sys.platform == "darwin", "macOS Seatbelt profile")
    def test_gradle_sandbox_allows_loopback_and_denies_external_socket(self):
        probe = """
import errno
import socket
with socket.socket() as server:
    server.bind(("127.0.0.1", 0))
    server.listen()
    with socket.create_connection(server.getsockname(), timeout=2) as client:
        incoming, _ = server.accept()
        incoming.close()
with socket.socket() as outbound:
    outbound.settimeout(2)
    assert outbound.connect_ex(("192.0.2.1", 443)) in (errno.EPERM, errno.EACCES)
"""
        subprocess.run(["/usr/bin/sandbox-exec", "-p", host.ANDROID_SANDBOX,
                        sys.executable, "-Ic", probe], check=True, timeout=10)

    def test_linux_worker_requires_an_active_isolated_loopback(self):
        with patch.object(host.kit_inventory, "_host", return_value=("Linux", "x86_64")), \
                patch.object(host.kit_inventory, "isolated_linux") as isolated, \
                patch.object(subprocess, "check_output") as link:
            isolated.return_value = False
            self.assertIn("--net", host._sandbox())
            link.assert_not_called()
            isolated.return_value = True
            link.return_value = b""
            self.assertIn("--net", host._sandbox())
            link.return_value = b"1: lo: <LOOPBACK,UP,LOWER_UP>"
            self.assertEqual(host._sandbox(), [])
            link.assert_called_with(["ip", "-o", "link", "show", "up", "dev", "lo"])

    def test_comparison_runs_after_both_packaging_jobs(self):
        with patch.object(host.subprocess, "run") as run:
            host.run(self.kit, "0" * 64, self.root, True)
        commands = [c.args[0] for c in run.call_args_list]
        self.assertEqual([cmd[-1] for cmd in commands[:2]],
                         [self.root / "first", self.root / "second/deeper"])
        self.assertIn("deny network*", commands[0][2])
        self.assertEqual(commands[-1][-3:],
                         ["--compare-unsigned", self.root / "first" / host.APK,
                          self.root / "second/deeper" / host.APK])


if __name__ == "__main__":
    unittest.main()
