"""Final Wasm call routing controls. No Wasm SDK or rebuild required."""
from pathlib import Path
import runpy
import unittest
from unittest.mock import patch


audit = runpy.run_path(str(Path(__file__).resolve().parents[1] / "wasm/check-draft-routing.py"))
PROFILE = audit["PROFILE"]
POWER = audit["POWER"]
PRODUCT = audit["PRODUCT"]
POINT = PROFILE + "point"
HACL = audit["HACL"]


def inspect(name, *calls):
    # Keep both wrappers in the address space even if a call was redirected.
    names = ["<import>", POWER, PRODUCT, *calls]
    body = "".join(f"  {i:x}: call {names.index(target)}\n" for i, target in enumerate(calls))
    audit["check_body"](name, body, names)


class DraftRoutingTests(unittest.TestCase):
    def test_stripped_indices(self):
        # One imported function, then the caller (1) and the target (2).
        # The CODE payload starts two bytes after the section's offset.
        module = (b"\0asm\x01\0\0\0" + bytes.fromhex(
            "01 04 01 60 00 00 02 07 01 01 6d 01 66 00 00 03 03 02 00 00 "
            "0a 09 02 04 00 10 02 0b 02 00 0b"))
        symbols = """ - e 9 IMPORT
 - 1c b CODE
 - 1d 5 /tmp/a.o:(caller)
 - 22 3 /tmp/b.o:(target)
"""
        text = """0000001e <CODE>:
0000001f <>:
  21: call 2
  23: end
00000024 <>:
  26: end
"""
        check = audit["check"]
        with patch.dict(audit["ROUTES"], {"caller": ["target"]}, clear=True):
            check(module, symbols, text)
            for wrong in [text.replace("call 2", "call 1"), text.replace("call 2", "call 0"),
                          text.replace("call 2", "call_indirect 2"),
                          text.replace("00000024", "00000023"), text.split("00000024")[0]]:
                with self.assertRaises(ValueError):
                    check(module, symbols, wrong)
            for stale in [symbols.replace("1d 5", "1e 5"), symbols.replace("22 3", "22 2"),
                          symbols.replace("target", "caller"), symbols + symbols]:
                with self.assertRaises(ValueError):
                    check(module, stale, text)

    def test_cipher_and_both_commitments(self):
        mark = PROFILE + "Scalar256_ofMark___redArg"
        inspect(audit["DRAW"], POWER, mark, PRODUCT)
        branch = audit["PROOF"] + "encodeBranch"
        inspect(branch, PRODUCT, POINT, PRODUCT, POINT, "lean_byte_array_copy_slice")
        for fallback in (POWER, PROFILE + "power", "__wrap_lean_nat_powmod", "lean_nat_powmod"):
            with self.assertRaises(ValueError):
                inspect(branch, PRODUCT, POINT, fallback, POINT, "lean_byte_array_copy_slice")
        with self.assertRaises(ValueError):
            inspect(audit["DRAW"], PROFILE + "power", mark, PRODUCT)

    def test_proof_and_product_order(self):
        for caller, target in [(audit["PROVE"], PROFILE + "Scalar256_mul"),
                               (PRODUCT, HACL + "mul"), (PRODUCT, HACL + "mod_precomp")]:
            calls = audit["ROUTES"][caller].copy()
            at = calls.index(target)
            calls[at], calls[at + 1] = calls[at + 1], calls[at]
            with self.assertRaises(ValueError):
                inspect(caller, *calls)
        with self.assertRaises(ValueError):
            inspect(PRODUCT, *audit["ROUTES"][PRODUCT], "take_result")

    def test_exponent_width(self):
        names = ["words", HACL + "mod_exp_consttime_precomp"]
        body = "  1: call 0\n  3: i32.const 256\n  6: local.get 4\n  8: local.get 3\n  a: call 1\n"
        check = audit["check_body"]
        check("power_words", body, names)
        for changed in ("i32.const 255", "local.get 0", "i32.const 256\n  5: i32.const 257"):
            with self.assertRaises(ValueError):
                check("power_words", body.replace("i32.const 256", changed), names)


if __name__ == "__main__":
    unittest.main()
