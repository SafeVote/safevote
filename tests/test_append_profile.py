"""Generated Lean C probe placement, without a compiler or a Lake build."""
from pathlib import Path
import runpy
import unittest


profile = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/append-profile/build.py"))
instrument = profile["instrument"]
NAME = "Recording_confirm___redArg"
PREFIX = "LEAN_EXPORT lean_object* lp_safevote_SafeVote_Format2_"
PARAMS = "(uint8_t v_mode_1_, lean_object* v_x_2_)"
HEADER = PREFIX + NAME + PARAMS
PROTOTYPE = HEADER + ";\n"
SIBLING = PREFIX + NAME + "___boxed" + PARAMS + "{\nreturn v_x_2_;\n}\n"
DEFINITION = HEADER + "{\nreturn v_x_2_;\n}\n"


class AppendProfileTests(unittest.TestCase):
    def test_only_exact_definition(self):
        source = PROTOTYPE + SIBLING + DEFINITION + PROTOTYPE
        expected = PROTOTYPE + SIBLING + HEADER + "{\nSV_MEASURE(7);\nreturn v_x_2_;\n}\n" + PROTOTYPE
        self.assertEqual(instrument(source, NAME, 7), expected)

    def test_missing_definition(self):
        for source in ("", PROTOTYPE, SIBLING, PROTOTYPE + SIBLING,
                       PROTOTYPE.rstrip() + " " + SIBLING):
            with self.subTest(source=source), self.assertRaisesRegex(ValueError, "got 0"):
                instrument(source, NAME, 7)

    def test_multiple_definitions(self):
        with self.assertRaisesRegex(ValueError, "got 2"):
            instrument(DEFINITION + PROTOTYPE + DEFINITION, NAME, 7)

    def test_distinct_probes_in_same_module(self):
        # The builder applies probes successively, preserving earlier insertions.
        probes = [(index, name) for index, (module, name) in enumerate(profile["PROBES"].values())
                  if module == "Submission"]
        self.assertGreaterEqual(len(probes), 2)
        source = expected = ""
        for index, name in probes:
            header = PREFIX + name + PARAMS + "{\n"
            end = "return v_x_2_;\n}\n"
            source += header + end
            expected += header + f"SV_MEASURE({index});\n" + end
        for index, name in probes:
            source = instrument(source, name, index)
        self.assertEqual(source, expected)


if __name__ == "__main__":
    unittest.main()
