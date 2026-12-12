"""The report reader must preserve case identities as well as totals."""
from pathlib import Path
import runpy
import unittest


checker = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/check-wire-vectors.py"))
codes = ["a.first", "b.second"]
events = ("registry\ta.first\nregistry\tb.second\nsuite\tExample\n"
          "wire\trow.good\tok\nwire\trow.bad\ta.first\n")


class ReportTests(unittest.TestCase):
    def render(self, data, suites=("Example",)):
        return checker["report"](data, codes, set(suites))

    def test_missing_code_is_visible(self):
        self.assertIn("| `b.second` | **Missing** |", self.render(events))

    def test_case_change_visible_at_equal_coverage(self):
        self.assertNotEqual(self.render(events), self.render(events.replace("row.bad", "row.other")))

    def test_registry_order_and_membership(self):
        with self.assertRaisesRegex(ValueError, "registries differ"):
            self.render(events.replace("a.first", "b.second", 1))
        with self.assertRaisesRegex(ValueError, "unregistered"):
            self.render(events + "wire\trow.other\ta.new\n")

    def test_control_is_local_to_group_and_suite(self):
        for bad in (events.replace("row.good", "other.good"),
                    events.replace("wire\trow.bad", "suite\tOther\nwire\trow.bad")):
            with self.assertRaisesRegex(ValueError, "control and a refusal"):
                self.render(bad, ("Example", "Other"))

    def test_missing_empty_or_repeated_suite(self):
        for tail in ("", "suite\tOther\n", "suite\tExample\n"):
            with self.assertRaisesRegex(ValueError, "suite"):
                self.render(events + tail, ("Example", "Other"))

    def test_duplicate_or_malformed_event(self):
        for tail in ("wire\trow.good\tb.second\n", "wire\trow\n", "extra\n"):
            with self.assertRaises(ValueError):
                self.render(events + tail)


if __name__ == "__main__":
    unittest.main()
