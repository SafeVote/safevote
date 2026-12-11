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


def inspect(name, *calls, extra=""):
    # Keep both wrappers in the address space even if a call was redirected.
    names = ["<import>", POWER, PRODUCT, *calls]
    body = "".join(f"  {i:x}: call {names.index(target)}\n" for i, target in enumerate(calls))
    audit["check_body"](name, body + extra, names)


class DraftRoutingTests(unittest.TestCase):
    def test_compiled_memory_bounds(self):
        memory = bytes.fromhex("05 06 01 01 85 01 80 20")
        globals_ = bytes.fromhex("06 09 01 7f 01 41 80 80 80 04 0b")
        data = bytes.fromhex("0b 0a 01 00 41 80 80 80 04 0b 01 2a")
        symbols = " - 0 8 MEMORY\n - 8 b GLOBAL\n - 13 c DATA\n"
        check = audit["check_memory"]
        check(memory + globals_ + data, symbols)
        for index, value in [(2, 2), (3, 0), (3, 3), (4, 0x80), (7, 0x21), (12, 0), (17, 3), (27, 3)]:
            changed = bytearray(memory + globals_ + data)
            changed[index] = value
            with self.subTest(index=index, value=value), self.assertRaises(ValueError):
                check(changed, symbols)

    def test_context_allocations(self):
        check = audit["check_context"]
        name = HACL + "mont_ctx_init"
        ops = ["i32.const 128", "i32.const 4", "call calloc"] * 2 + ["i32.const 16", "call malloc"]
        check(name, ops)
        for index in (0, 1, 3, 4, 6):
            changed = ops.copy()
            changed[index] = "i32.const 32"
            with self.subTest(index=index), self.assertRaises(ValueError):
                check(name, changed)
        with self.assertRaises(ValueError):
            check(name, ops + ["i32.const 16", "call malloc"])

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

    def test_mask_slot_and_capture(self):
        # The closure stores table slot 2, not the callback's function index 129.
        names = ["other"] * 129 + [audit["BYTE_MASK"]]
        table = bytes.fromhex("09 09 01 00 41 01 0b 02 00 81 01")
        name = audit["MASK"]
        symbols = f" - 0 b ELEM\n 20 55 10    {name}___closed__0_value\n"
        body = [
            "i32.const 20", "call lean_alloc_object", "local.tee 3", "i32.const 65539",
            "i32.store 12", "local.get 3", "i32.const 2", "i32.store 8", "local.get 3",
            "i64.const -792633534417207295", "i64.store 0:p2align=2", "local.get 3",
            "local.get 0", "i32.const 1", "i32.shl", "i32.const 1", "i32.or", "i32.store 16",
            "local.get 3", "local.get 1", "call lean_byte_array_data", "call lean_array_to_list",
            "local.get 2", "call lean_byte_array_data", "call lean_array_to_list", "i32.const 32",
            "call " + audit["ZIP"], "call lean_array_mk", "call lean_byte_array_mk", "end",
        ]
        check = audit["check_selector"]
        check(name, body, table, symbols, names)
        for wrong in (table[:-2] + b"\x80\x01", table[:-3] + b"\x81\x01\0",
                      table[:5] + b"\x02" + table[6:], table[:7] + b"\x01" + table[8:]):
            with self.assertRaises(ValueError):
                check(name, body, wrong, symbols, names)
        for i, op in [(3, "i32.const 3"), (6, "i32.const 129"), (12, "local.get 1"),
                      (17, "i32.store 8"), (22, "local.get 1"), (25, "i32.const 0")]:
            with self.assertRaisesRegex(ValueError, "scalar selector"):
                check(name, [*body[:i], op, *body[i + 1:]], table, symbols, names)

    def test_scalar_mask_operations(self):
        equality = ["local.get 1", "local.get 0", "i64.eq", "local.get 2", "local.get 3",
                    "call " + audit["MASK"], "end"]
        mask = [
            "local.get 2", "i32.const 1", "i32.shr_u", "local.get 0", "i32.const 1", "i32.shr_u",
            "local.tee 0", "i32.const -1", "i32.add", "i32.and", "local.get 1", "i32.const 1",
            "i32.shr_u", "i32.const 0", "local.get 0", "i32.sub", "i32.and", "i32.or",
            "i32.const 1", "i32.shl", "i32.const 510", "i32.and", "i32.const 1", "i32.or", "end",
        ]
        check = audit["check_selector"]
        for name, ops, changes in [
            (audit["SCALAR"] + "selectEq", equality, [(1, "local.get 1"), (4, "local.get 2")]),
            (audit["BYTE_MASK"], mask, [(8, "i32.sub"), (10, "local.get 2"), (17, "i32.xor"),
                                        (20, "i32.const 254"), (21, "br_if 0")]),
        ]:
            check(name, ops, b"", "", [])
            for i, op in changes:
                with self.assertRaisesRegex(ValueError, "scalar selector"):
                    check(name, [*ops[:i], op, *ops[i + 1:]], b"", "", [])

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

    def test_adapter_and_library_call_forms(self):
        # Keep every expected direct call in place. An extra indirect transfer
        # must itself be a refusal, even in a helper with no direct callees.
        boundaries = {
            POWER: ["safevote_power_bytes"],
            PRODUCT: [*audit["ROUTES"][PRODUCT]],
            "words": ["lean_nat_big_shiftr", "lean_uint32_of_big_nat", "lean_dec_ref_cold"] * 2,
            HACL + "mod_precomp": ["areduction", audit["KMUL"], "reduction"],
            "reduction": [],
        }
        for caller, calls in boundaries.items():
            inspect(caller, *calls)
            for op in ("call_indirect 0, 0", "return_call_indirect 0, 0", "call_ref 1",
                       "return_call_ref 1", "return_call 1"):
                with self.subTest(caller=caller, op=op), self.assertRaisesRegex(
                        ValueError, "Unexpected call form"):
                    inspect(caller, *calls, extra=f"  ff: {op}\n")
            for target in ("malloc", "lean_dec_ref_cold", "lean_apply_3", "lean_nat_powmod"):
                with self.subTest(caller=caller, target=target), self.assertRaisesRegex(
                        ValueError, "Unexpected linked calls"):
                    inspect(caller, *calls, target)

    def test_library_targets(self):
        # Recursive/unrolled library calls may repeat. Every required target
        # must remain and no new call edge can replace a direct multiplication.
        targets = [audit["KSQR"], audit["KMUL"], audit["EQ"], "reduction", "areduction"]
        inspect("exp_consttime_precomp", *targets, targets[0])
        for calls in (targets[1:], targets + ["lean_nat_powmod"]):
            with self.assertRaisesRegex(ValueError, "Unexpected linked calls"):
                inspect("exp_consttime_precomp", *calls)
        setup = ["calloc", "calloc", audit["EQ"], HACL + "add_mod", audit["INVERSE"], "malloc"]
        inspect(HACL + "mont_ctx_init", *setup)
        with self.assertRaisesRegex(ValueError, "Unexpected linked calls"):
            inspect(HACL + "mont_ctx_init", *setup[:-1])

    def test_scratch_frames(self):
        check = audit["check_frame"]
        frame = ["global.get 0", "i32.const 14336", "i32.sub", "global.set 0", "global.set 0"]
        check("exp_consttime_precomp", frame)
        check(audit["KMUL"], [])
        with self.assertRaisesRegex(ValueError, "stack frame"):
            check(audit["KMUL"], frame)
        with self.assertRaisesRegex(ValueError, "stack frame"):
            check("exp_consttime_precomp", [frame[0], "i32.const 18432", *frame[2:]])
        with self.assertRaisesRegex(ValueError, "square scratch"):
            check(audit["SQUARE"], frame)

    def test_scratch_cleanup(self):
        check = audit["check_cleanup"]
        sequence = [
            "global.get 0", "i32.const 16384", "i32.sub", "local.tee 0", "global.set 0",
            "block", "block", "local.get 0", "i32.const 0", "i32.le_u", "br_if 0",
            "local.get 0", "local.tee 1", "i32.const 8388608", "i32.const -16384",
            "i32.add", "i32.le_u", "br_if 1", "end", "unreachable", "end",
            "local.get 1", "i32.const 0", "i32.const 16384", "memory.fill 0",
            "local.get 0", "i32.const 16384", "i32.add", "global.set 0", "end",
        ]
        check(audit["WIPE"], sequence)
        for i, op in [(2, "i32.add"), (13, "i32.const 16777216"), (19, "nop"),
                      (23, "i32.const 8192"), (24, "nop"), (26, "i32.const 16380")]:
            with self.assertRaisesRegex(ValueError, "scratch cleanup"):
                check(audit["WIPE"], [*sequence[:i], op, *sequence[i + 1:]])

    def test_compiled_exponent_cleanup(self):
        check = audit["check_cleanup"]
        before = ["i32.const 256", "local.get 4", "local.get 3", "call " + audit["EXP"],
                  "call clear_hacl_stack"]
        clear = []
        for offset in range(0, 32, 4):
            clear.extend(["local.get 4", "i32.const 0", f"i32.store {offset}"])
        after = ["local.get 4", "i32.const 32", "i32.add", "global.set 0", "end"]
        check("power_words", before + clear + after)
        with self.assertRaisesRegex(ValueError, "buffer cleanup"):
            check("power_words", before[:-1] + clear + after)
        for wrong in [clear[:-3], clear[:-3] + clear[:3], ["local.get 3", *clear[1:]],
                      [clear[0], "i32.const 1", *clear[2:]], ["return", *clear]]:
            with self.assertRaisesRegex(ValueError, "buffer cleanup"):
                check("power_words", before + wrong + after)

    def test_compiled_buffer_loops(self):
        check = audit["check_cleanup"]
        loop = audit["clear_loop"]
        base = loop(["local.get 0"], 512, 2, 5)
        result = loop(["local.get 1"], 512, 2, 5)
        tail = ["local.get 3", "end"]
        check("take_result", base + result + tail)
        for wrong in [base, loop(["local.get 1"], 256, 2, 5),
                      ["i32.const 64" if op == "i32.const 32" else op for op in result],
                      ["i32.const 536" if op == "i32.const 540" else op for op in result],
                      ["br_if 1" if op == "br_if 0" else op for op in result]]:
            with self.assertRaisesRegex(ValueError, "buffer cleanup"):
                check("take_result", base + wrong + tail)

    def test_compiled_product_cleanup(self):
        def at(offset):
            return ["local.get 4", f"i32.const {offset}", "i32.add"]

        loop = audit["clear_loop"]
        base, left, right, wide = map(at, (2560, 2048, 1536, 512))
        mul = ["local.get 0", "local.get 1", *base, *left, "call power_words",
               "local.get 2", "local.get 3", *base, *right, "call power_words",
               *left, *right, *wide, "call " + HACL + "mul", "call clear_hacl_stack"]
        reduce = ["i32.const 0", "i32.load 1234", *wide, "local.get 4", "call " + HACL + "mod_precomp",
                  "call clear_hacl_stack"]
        result = [*base, "local.get 4", "call take_result", "local.set 1", "local.get 4",
                  "i32.const 3072", "i32.add", "global.set 0", "local.get 1", "return",
                  "end", "unreachable", "end"]
        first, second = (loop(address, 512, 3, 1) for address in (left, right))
        product = loop(wide, 1024, 3, 1)
        check = audit["check_cleanup"]
        check(PRODUCT, mul + first + second + reduce + product + result)
        for wrong in [first + first + reduce + product, first + second + reduce,
                      reduce + first + second + product,
                      first + second + reduce + loop(wide, 512, 3, 1)]:
            with self.assertRaisesRegex(ValueError, "buffer cleanup"):
                check(PRODUCT, mul + wrong + result)

    def test_exponent_width(self):
        names = ["words", HACL + "mod_exp_consttime_precomp", "clear_hacl_stack"]
        body = "  1: call 0\n  3: i32.const 256\n  6: local.get 4\n  8: local.get 3\n  a: call 1\n  c: call 2\n"
        check = audit["check_body"]
        check("power_words", body, names)
        for changed in ("i32.const 255", "local.get 0", "i32.const 256\n  5: i32.const 257"):
            with self.assertRaises(ValueError):
                check("power_words", body.replace("i32.const 256", changed), names)


if __name__ == "__main__":
    unittest.main()
