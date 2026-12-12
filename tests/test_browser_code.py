"""Small call graphs and compiler output for the private arithmetic report."""
import os
from pathlib import Path
import runpy
import subprocess
import sys
import unittest
from unittest.mock import patch


audit = runpy.run_path(str(Path(__file__).resolve().parents[1] / "wasm/measure-browser-code.py"))
NAMES = ["<import>", "power", "square", "product"]
OFFSETS = [0x10, 0x20, 0x30]
TEXT = """0000000f <CODE>:
00000010 <>:
  11: call 2
  13: call 2
  15: end
00000020 <>:
  21: call 2
  23: call_indirect 2
  26: call_indirect 2
  29: call 0
  2b: end
00000030 <>:
  31: end
"""
RECORD = """--- WebAssembly code ---
name: wasm-function[1]
index: 1
kind: wasm function
compiler: Liftoff
Instructions (size = 12, test)
--- End code ---
"""


class BrowserCodeTests(unittest.TestCase):
    def test_graph_stops_at_indirect_boundary_and_preserves_repeated_sites(self):
        walk = audit["direct_graph"](NAMES, OFFSETS, TEXT)
        self.assertEqual(walk(["power"]), (
            {1: [2], 2: [0, 2]}, {0}, {2: [[0x23, 2], [0x26, 2]]}))
        self.assertEqual(walk(["product"]), ({3: []}, set(), {}))
        self.assertEqual(walk(["power", "product"])[0], {1: [2], 2: [0, 2], 3: []})

    def test_padded_type_and_table_indices(self):
        check = audit["check_sites"]
        data = bytes.fromhex("11 82 80 80 80 00 80 80 80 80 00")
        check(data, {1: [[0, 2]]})
        for calls in ([[0, 1]], [[0, 2], [0, 2]], [[1, 2]], [[11, 2]]):
            with self.subTest(calls=calls), self.assertRaises(ValueError):
                check(data, {1: calls})
        with self.assertRaises(ValueError):
            check(bytes.fromhex("11 02 01"), {1: [[0, 2]]})

    def test_never_silently_lose_edges(self):
        for change in ("11: call 4", "11: call_ref 2", "11: <unknown>", "11: call",
                       "11: return_call 2", "20: call 2", "11: call_indirect 0 2"):
            with self.subTest(change=change), self.assertRaises(ValueError):
                audit["direct_graph"](NAMES, OFFSETS, TEXT.replace("11: call 2", change))(["power"])
        with self.assertRaises(ValueError):
            audit["direct_graph"](NAMES, OFFSETS, TEXT.split("00000030")[0])

    def test_reject_missing_repeated_and_partial_records(self):
        rows = audit["compiler_rows"]

        def compile_record(output):
            with patch.dict(rows.__globals__, {"compiler_output": lambda _: output}):
                return rows("browser", b"abc", "Liftoff", "--liftoff-only", {1}, NAMES)

        done = "<html><output>compiled 3</output></html>"
        self.assertEqual(compile_record(RECORD + done)[1]["instructionBytes"], 12)
        for output in (RECORD, done, RECORD * 2 + done, RECORD[:-8] + done,
                       RECORD.replace("Liftoff", "TurboFan") + done):
            with self.subTest(output=output), self.assertRaises(ValueError):
                compile_record(output)

    @unittest.skipUnless(hasattr(os, "openpty"), "The browser measurement requires a PTY")
    def test_renderer_exits_without_flushing(self):
        # The final line would be lost with a block-buffered pipe.
        result = audit["compiler_output"]([
            sys.executable, "-I", "-c", "import os; print('last function'); os._exit(0)"])
        self.assertEqual(result, "last function\n")
        with self.assertRaises(subprocess.CalledProcessError):
            audit["compiler_output"]([sys.executable, "-I", "-c", "raise SystemExit(2)"])


if __name__ == "__main__":
    unittest.main()
