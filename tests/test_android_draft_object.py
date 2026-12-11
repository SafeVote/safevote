"""Check the relocatable-object boundary without compiling a phone runtime."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import android_draft_object as draft


class AndroidDraftObjectTests(unittest.TestCase):
    def test_bridge_roots(self):
        source = draft.BRIDGE.read_text()
        roots = draft.required_symbols(source)
        self.assertIn("safevote_lean_draft_select_v1", roots)
        self.assertIn("safevote_lean_tally_v1", roots)
        self.assertIn("initialize_safevote_SafeVote_Format2_PrivateDraft", roots)
        with self.assertRaisesRegex(ValueError, "Missing native draft"):
            draft.required_symbols(source.replace("safevote_lean_draft_begin_v1", "removed"))

    def test_runtime_callbacks_survive_section_collection(self):
        # object.cpp is linked later. An undefined callback used to pass the
        # import allowlist and surface only during the full NDK link.
        roots = draft.required_symbols(draft.BRIDGE.read_text())
        symbols = "".join(f"{entry} T 0 8\n" for entry in sorted(roots))
        imports = "lean_initialize_runtime_module U 0 0\nlean_nat_powmod U 0 0\n"
        for name in ("lean_list_to_array", "lean_array_to_list_impl", "lean_io_eprintln"):
            with self.subTest(name=name):
                self.assertIn(name, roots)
                missing = symbols.replace(f"{name} T ", f"{name} U ")
                with self.assertRaisesRegex(ValueError, "Missing generated.*" + name):
                    draft.check_symbols(roots, missing + imports)

    def test_object_symbols(self):
        roots = draft.required_symbols(draft.BRIDGE.read_text())
        symbols = "".join(f"{entry} T 0 8\n" for entry in sorted(roots))
        imports = ["__aarch64_ldadd4_relax", "lean_initialize_runtime_module", "lean_nat_powmod", "malloc"]
        listing = symbols + "".join(f"{name} U 0 0\n" for name in imports)
        self.assertEqual(draft.check_symbols(roots, listing), imports)
        with self.assertRaisesRegex(ValueError, "Missing generated"):
            draft.check_symbols(roots, listing.replace(" T ", " D ", 1))
        with self.assertRaisesRegex(ValueError, "Missing portable"):
            draft.check_symbols(roots, symbols)
        for name in ("initialize_Init", "lp_safevote_helper", "__gmpz_powm"):
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, "Unexpected imports"):
                draft.check_symbols(roots, listing + f"{name} U 0 0\n")

    def test_ndk_pair_and_target_sysroot(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            cc = root / "bin" / (draft.TARGET + "-clang")
            cxx = cc.with_name(cc.name + "++")
            cc.parent.mkdir()
            with self.assertRaisesRegex(ValueError, "CC_ANDROID"):
                draft.ndk_tools(cc)
            for tool in (cc, cxx, cc.with_name("llvm-nm"), cc.with_name("llvm-readelf")):
                tool.symlink_to(sys.executable)
            with self.assertRaisesRegex(ValueError, "API 28"):
                draft.ndk_tools(cc)
            for name in ("include/android/api-level.h", "include/c++/v1/vector",
                         "lib/aarch64-linux-android/28/libc.so", "lib/aarch64-linux-android/libc++_static.a"):
                path = root / "sysroot/usr" / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.touch()
            self.assertEqual(draft.ndk_tools(cc), (cc, cxx))
            with self.assertRaisesRegex(ValueError, "CC_ANDROID"):
                draft.ndk_tools(cc.resolve())

    def test_exact_public_surface(self):
        exports = draft.bridge_exports()
        self.assertIn("safevote_verify_tally_v1", exports)
        self.assertIn("safevote_draft_select_v1", exports)
        self.assertIn("safevote_draft_free_v1", exports)
        listing = "".join(f"{name} T 0 8\n" for name in sorted(exports))
        draft.check_exports(listing)
        for bad in ("", listing.replace(" T ", " D ", 1), listing + "lean_nat_powmod T 0 8\n"):
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, "Unexpected Android exports"):
                draft.check_exports(bad)

    def test_full_link_requires_both_jni_controls(self):
        with tempfile.TemporaryDirectory() as folder:
            work = Path(folder)
            cc = work / (draft.TARGET + "-clang")
            cxx = cc.with_name(cc.name + "++")
            obj = work / "generated.o"
            listing = "".join(f"{name} T 0 8\n" for name in draft.bridge_exports())
            rejected = Mock(side_effect=ValueError("bad JNI closure"))
            with patch.object(draft.core, "run") as run, \
                    patch.object(draft.core, "output", return_value=listing), \
                    patch.object(draft.runpy, "run_path", return_value={"build_native": rejected}):
                (work / "include").mkdir()
                with self.assertRaisesRegex(ValueError, "bad JNI closure"):
                    draft.link_ndk(work, work, work, (cc, cxx), obj, 1)
            rejected.assert_called_once_with(work / "jni", cc, [work / "libsafevote.so"])
            link = run.call_args.args
            self.assertEqual(link[0], cxx)
            self.assertIn(obj, link)
            self.assertIn("-static-libstdc++", link)
            self.assertIn("-Wl,-z,defs,-z,text,-z,max-page-size=16384", link)
            for name in ("safevote.c", "ios-runtime.cpp", "io_stubs.cpp", "mpz.cpp"):
                self.assertIn(work / (name + ".o"), link)

    def test_reference_names_are_defined_functions(self):
        imports = ["lean_alloc_object", "malloc"]
        for prefix in ("", "_"):
            self.assertEqual(draft.check_reference(imports, f"{prefix}lean_alloc_object T 0 8"), 1)
        for listing in ("lean_alloc_object U 0 0", "lean_alloc_object D 0 8", ""):
            with self.assertRaisesRegex(ValueError, "Missing runtime"):
                draft.check_reference(imports, listing)


if __name__ == "__main__":
    unittest.main()
