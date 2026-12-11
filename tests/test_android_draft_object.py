"""Check the relocatable-object boundary without compiling a phone runtime."""
from pathlib import Path
import sys
import unittest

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

    def test_reference_names_are_defined_functions(self):
        imports = ["lean_alloc_object", "malloc"]
        for prefix in ("", "_"):
            self.assertEqual(draft.check_reference(imports, f"{prefix}lean_alloc_object T 0 8"), 1)
        for listing in ("lean_alloc_object U 0 0", "lean_alloc_object D 0 8", ""):
            with self.assertRaisesRegex(ValueError, "Missing runtime"):
                draft.check_reference(imports, listing)


if __name__ == "__main__":
    unittest.main()
