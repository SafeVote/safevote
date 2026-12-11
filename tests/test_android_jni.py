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

    def test_readelf_must_account_for_the_whole_dynamic_table(self):
        table = """Dynamic section at offset 0x320 contains 4 entries:
  Tag                Type       Name/Value
  0x000000000000001d (RUNPATH)  Library runpath: [$ORIGIN]
  0x0000000000000001 (NEEDED)   Shared library: [libleanshared.so]
  0x000000000000000e (SONAME)   Library soname: [libsafevote.so]
  0x0000000000000000 (NULL)     0x0
"""
        def inspect(output, warnings=""):
            with patch.object(subprocess, "run", return_value=subprocess.CompletedProcess(
                    [], 0, output, warnings)):
                return probe["dependencies"](Path("llvm-readelf"), Path("libsafevote.so"))

        self.assertEqual(inspect(table), {"libleanshared.so"})
        for bad in (table.replace("libsafevote.so", "libother.so"),
                    table.replace("libleanshared.so", "/host/lib.so"),
                    table.replace("libleanshared.so", "libc.so.6"),
                    table.replace("$ORIGIN", "$ORIGIN:/host"),
                    table.replace("4 entries", "5 entries"), table + table, ""):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                inspect(bad)
        with self.assertRaisesRegex(ValueError, "dynamic table"):
            inspect(table, "warning: bad string table")

    def test_transitive_runtime_set_and_both_bridges(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            cc = root / "bin/aarch64-linux-android28-clang"
            api = root / "sysroot/usr/lib/aarch64-linux-android/28"
            api.mkdir(parents=True)
            header = b"\x7fELF\x02\x01\x01" + bytes(9) + b"\x03\x00\xb7\x00"
            with self.assertRaisesRegex(ValueError, "Clang driver"):
                probe["check_closure"](cc.with_name("aarch64-linux-android35-clang"), {})
            with self.assertRaisesRegex(ValueError, "NDK stubs"):
                probe["check_closure"](cc, {})
            (api / "libc.so").write_bytes(header)
            (api / "libc++.so").write_text("INPUT(-lc++_shared)")
            inputs = {"libsafevote.so": {"libleanshared.so", "libc.so"},
                      "libleanshared.so": {"libc++_shared.so"}, "libc++_shared.so": {"libc.so"}}
            for name in (*inputs, "libc.so", "libunused.so"):
                (root / name).write_bytes(header)

            def inspect(reader, library):
                self.assertEqual(reader, cc.with_name("llvm-readelf"))
                if library.name == probe["JNI"]:
                    return variants[library.parent.name]
                return inputs[library.name]

            def link(argv, **kwargs):
                self.assertIn("-Wl,-soname," + probe["JNI"], argv)
                argv[-1].write_bytes(header)

            def build(names):
                with tempfile.TemporaryDirectory(dir=root) as work:
                    probe["build_native"](Path(work), cc, [root / name for name in names])

            variants = {"checked": {"libsafevote.so", "libc.so"}, "short": {"libsafevote.so"}}
            with patch.dict(probe["build_native"].__globals__, dependencies=inspect), \
                    patch.object(subprocess, "run", side_effect=link) as compiler:
                for names, reason in ((list(inputs)[:2], "Missing Android runtime"),
                                      ([*inputs, "libc.so"], "replace"),
                                      ([*inputs, "libunused.so"], "outside")):
                    with self.assertRaisesRegex(ValueError, reason):
                        build(names)
                compiler.assert_not_called()
                build(inputs)
                self.assertEqual(compiler.call_count, 2)
                variants["short"] = {"libc.so"}
                with self.assertRaisesRegex(ValueError, "JNI dependencies: short"):
                    build(inputs)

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
