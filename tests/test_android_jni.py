"""Check the device transport contract without an NDK or connected device."""
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
probe = runpy.run_path(str(ROOT / "scripts/check-android-jni.py"))


class AndroidJniTests(unittest.TestCase):
    def test_untrusted_compiler_input(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            url, = (u for u in probe["android_maven"].manifest() if u.endswith("/builder-8.8.2.jar"))
            jar = root / probe["android_maven"]._relative(url)
            jar.parent.mkdir(parents=True)
            jar.write_bytes(b"other D8")
            with patch.object(subprocess, "run") as run:
                with self.assertRaisesRegex(ValueError, "Unexpected Kotlin input"):
                    probe["build_dex"](root, root)
                run.assert_not_called()

    def test_desktop_library_and_prebuilt_observer_refused(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            desktop = root / "libsafevote.so"
            desktop.write_bytes(b"\x7fELF\x02\x01\x01" + bytes(9) + b"\x03\x00\x3e\x00")
            with self.assertRaisesRegex(ValueError, "arm64"):
                probe["check_library"](desktop)
            with self.assertRaisesRegex(ValueError, "prebuilt JNI"):
                probe["build_native"](root, None, [root / probe["JNI"]])

    def test_fresh_process_and_exact_negative_control(self):
        success = (0, b"JNI cleanup checked\n")
        fault = (87, b"")
        for first, second, passes in ((success, fault, True), ((0, b""), fault, False),
                                      (success, success, False), (success, (86, b""), False)):
            with self.subTest(first=first, second=second):
                results = iter((first, second))
                trials, commands = [], []

                def run(argv, **kwargs):
                    commands.append(argv)
                    if "/system/bin/app_process64" in argv:
                        trials.append(kwargs["input"])
                        return subprocess.CompletedProcess(argv, *next(results))
                    return subprocess.CompletedProcess(argv, 0)

                with patch.object(subprocess, "check_output", return_value=b"arm64-v8a\n"), \
                        patch.object(subprocess, "run", side_effect=run):
                    args = ("test-device", Path("test/probe.jar"), [], b"\x00\xff\r\n")
                    if passes:
                        probe["device"](*args)
                    else:
                        with self.assertRaisesRegex(ValueError, "probe failed"):
                            probe["device"](*args)
                self.assertEqual(trials, [args[-1]] * (2 if first == success else 1))
                self.assertTrue(all(cmd[:3] == ["adb", "-s", args[0]] for cmd in commands))
                self.assertEqual(commands[-1][-3:], ["rm", "-rf", commands[0][-1]])


if __name__ == "__main__":
    unittest.main()
