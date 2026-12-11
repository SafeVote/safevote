"""Offline Android NDK inventory tests using only synthetic package contents."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import android_ndk as ndk


class AndroidNdkTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()
        self.home = self.base / "example ndk"
        self.tag = "darwin-x86_64" if sys.platform == "darwin" else "linux-x86_64"
        self.root = self.home / "toolchains/llvm/prebuilt" / self.tag
        self.cc = self.root / "bin/aarch64-linux-android28-clang"
        self.cc.parent.mkdir(parents=True)
        self.properties = self.home / "source.properties"
        self.properties.write_bytes(b"Pkg.Desc = Android NDK\nPkg.Revision = 27.3.13750724\n")
        for tool in ("clang-18", "lld", "llvm-nm", "llvm-readelf", self.cc.name):
            path = self.cc.with_name(tool)
            path.write_text(tool)
            path.chmod(0o755)
        for alias, target in (("clang", "clang-18"), ("clang++", "clang"), ("ld.lld", "lld"),
                              (self.cc.name + "++", "../bin/clang++")):
            self.cc.with_name(alias).symlink_to(target)
        for name in ("sysroot/usr/include/android/api-level.h", "sysroot/usr/include/c++/v1/vector",
                     "sysroot/usr/include/jni.h", "sysroot/usr/lib/aarch64-linux-android/28/libc.so",
                     "sysroot/usr/lib/aarch64-linux-android/libc++_static.a",
                     "lib/clang/18/include/stddef.h"):
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(name)
        (self.root / "lib/clang/current").symlink_to("18")
        self.data = ndk.inventory(self.cc)
        self.pin = hashlib.sha256(self.data).hexdigest()

    def test_relocation_and_host(self):
        other = self.base / "copy"
        shutil.copytree(self.home, other, symlinks=True)
        copy = other / self.cc.relative_to(self.home)
        os.utime(copy, (1, 1))
        self.assertEqual(ndk.inventory(copy), self.data)
        self.assertNotIn(os.fsencode(self.home), self.data)
        self.assertEqual(json.loads(self.data)["revision"], "27.3.13750724")
        self.assertEqual(json.loads(self.data)["links"]["bin/clang++"], "clang")
        ndk.verify(copy, self.pin)
        for system, arch, tag in (("Linux", "x86_64", "linux-x86_64"),
                                  ("Darwin", "arm64", "darwin-x86_64")):
            with patch.object(ndk.kit_inventory, "_host", return_value=(system, arch)):
                cc = self.root.parent / tag / "bin" / self.cc.name
                if tag != self.tag:
                    with self.assertRaisesRegex(ValueError, "CC_ANDROID"):
                        ndk.inventory(self.cc)
                    shutil.copytree(self.root, cc.parents[1], symlinks=True)
                self.assertEqual(json.loads(ndk.inventory(cc))["hostTag"], tag)

    def test_content_mode_and_link_changes(self):
        for name in ("bin/clang-18", "bin/llvm-nm", "bin/lld", "lib/clang/18/include/stddef.h",
                     "sysroot/usr/include/jni.h", "sysroot/usr/lib/aarch64-linux-android/28/libc.so"):
            path = self.root / name
            original = path.read_bytes()
            path.write_bytes(b"!" + original[1:])
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, "differs"):
                ndk.verify(self.cc, self.pin)
            path.write_bytes(original)
        extra = self.root / "bin/clang.cfg"
        extra.touch()
        with self.assertRaisesRegex(ValueError, "differs"):
            ndk.verify(self.cc, self.pin)
        extra.unlink()
        properties = self.properties.read_bytes()
        self.properties.write_bytes(properties + b"Pkg.ReleaseName = r27d\n")
        with self.assertRaisesRegex(ValueError, "differs"):
            ndk.verify(self.cc, self.pin)
        self.properties.write_bytes(properties)
        alias = self.cc.with_name("clang++")
        alias.unlink()
        alias.symlink_to("clang-18")  # Same target bytes, different link.
        with self.assertRaisesRegex(ValueError, "differs"):
            ndk.verify(self.cc, self.pin)
        self.cc.chmod(0o644)
        with self.assertRaisesRegex(ValueError, "executable"):
            ndk.inventory(self.cc)

    def test_driver_version_and_required_inputs(self):
        for cc in (self.cc.relative_to(self.home), self.cc.with_name("aarch64-linux-android29-clang"),
                   self.cc.with_name("clang"), self.cc.with_name("x86_64-linux-android28-clang")):
            with self.assertRaisesRegex(ValueError, "CC_ANDROID"):
                ndk.inventory(cc)
        good = self.properties.read_bytes()
        for bad in (b"", good + good, good.replace(b"27.3.", b"27.2."), good.replace(b"NDK", b"SDK")):
            self.properties.write_bytes(bad)
            with self.assertRaises(ValueError):
                ndk.inventory(self.cc)
        self.properties.write_bytes(good)
        (self.root / "sysroot/usr/lib/aarch64-linux-android/libc++_static.a").unlink()
        with self.assertRaisesRegex(ValueError, "sysroot"):
            ndk.inventory(self.cc)

    def test_nonlocal_or_invalid_entries(self):
        link = self.root / "bin/extra"
        for target in ("../../other", str(self.cc), "extra", "absent", "clang/../clang"):
            link.symlink_to(target)
            with self.subTest(target=target), self.assertRaises(ValueError):
                ndk.inventory(self.cc)
            link.unlink()
        os.link(self.cc, link)
        with self.assertRaises(ValueError):
            ndk.inventory(self.cc)
        link.unlink()
        os.mkfifo(link)
        with self.assertRaises(ValueError):
            ndk.inventory(self.cc)
        link.unlink()
        alias = self.base / "alias"
        alias.symlink_to(self.home)
        with self.assertRaisesRegex(ValueError, "symlinks"):
            ndk.inventory(alias / self.cc.relative_to(self.home))

    def test_command(self):
        def run(*args, **env):
            return subprocess.run([sys.executable, "-IB", ndk.__file__, *args], capture_output=True,
                                  env={"CC_ANDROID": str(self.cc), **env})

        self.assertEqual(run("inventory").stdout, self.data)
        self.assertEqual(run("verify", self.pin, LLVM_NM=str(self.cc.with_name("llvm-nm"))).returncode, 0)
        for result in (run("verify", "0" * 64), run("verify", self.pin.upper()),
                       run("inventory", CC_ANDROID=""), run("inventory", LLVM_NM="/other/llvm-nm")):
            self.assertEqual(result.returncode, 1)
            self.assertFalse(result.stdout)


if __name__ == "__main__":
    unittest.main()
