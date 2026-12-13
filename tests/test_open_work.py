"""Regression checks for finish conditions and evidence in the work register."""
from pathlib import Path
import runpy
import unittest


register = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/check-open-work.py"))
header = register["HEADER"] + "\n| --- | --- | --- | --- |\n"


def item(key="CORE-01", state="Open", finish="Interrupt and resume the original signed round."):
    return f'| <a id="{key.lower()}"></a>{key} | {state} | Resume signing | {finish} |\n'


class CompletionTests(unittest.TestCase):
    def test_empty_finish(self):
        with self.assertRaisesRegex(ValueError, "finish condition"):
            register["check"](header + item(finish=""))

    def test_formatting_cannot_hide_a_placeholder_or_repeated_outcome(self):
        for finish in (
            "Done.", "**Completed**", "When done", "Work is complete.", "**TBD**", "…", "To be determined.", "[Resume signing](#core-01).",
            "[TBC](decision.md)", "N/A", "**Pending**", "To be confirmed.", "To be defined.",
        ):
            with self.subTest(finish=finish), self.assertRaisesRegex(ValueError, "finish condition"):
                register["check"](header + item(finish=finish))

    def test_concrete_condition_may_mention_pending_status(self):
        counts = register["check"](header + item(finish="Restart with a pending signature and verify its receipt."))
        self.assertEqual(counts, {"Open": 1})

    def test_commented_out_condition_is_missing(self):
        for finish in ("<!-- verify both checkpoints -->", "**Pending** <!-- verify both -->"):
            with self.subTest(finish=finish), self.assertRaisesRegex(ValueError, "finish condition"):
                register["check"](header + item(finish=finish))

    def test_only_rendered_links_count_as_done_evidence(self):
        reference = "[cases](../tests/test_open_work.py)"
        for literal in (f"<!-- {reference} -->", f"`{reference}`", f"``literal ` {reference}``"):
            with self.subTest(literal=literal), self.assertRaisesRegex(ValueError, "evidence link"):
                register["check"](header + item(state="Done", finish=f"See {literal}."))

        live = "Run [`test_open_work.py`](../tests/test_open_work.py)."
        counts = register["check"](header + item(state="Done", finish=live))
        self.assertEqual(counts, {"Done": 1})

    def test_register_cannot_be_its_own_evidence(self):
        with self.assertRaisesRegex(ValueError, "evidence link"):
            register["check"](header + item(state="Done", finish="See [entry](open-work.md#core-01)."))

    def test_table_needs_a_rendered_separator(self):
        with self.assertRaisesRegex(ValueError, "table separator"):
            register["check"](register["HEADER"] + "\n" + item())
        with self.assertRaisesRegex(ValueError, "empty work table"):
            register["check"](header + header + item())

    def test_removing_referenced_row_or_table_is_visible(self):
        core = header + item()
        audit = header + item("AUDIT-01")
        summary = "See the [audit](#audit-01).\n\n"
        plan = "See [core acceptance](docs/open-work.md#core-01)."
        self.assertEqual(register["check"](summary + core + "\n" + audit, master_plan=plan), {"Open": 2})
        with self.assertRaisesRegex(ValueError, "unknown related work item #audit-01"):
            register["check"](summary + core, master_plan=plan)
        with self.assertRaisesRegex(ValueError, "MASTER_PLAN.md:1: unknown related work item #core-01"):
            register["check"](summary + audit, master_plan=plan)

    def test_reused_id(self):
        with self.assertRaisesRegex(ValueError, "duplicate"):
            register["check"](header + item() + item())

    def test_prior_register_preserves_unreferenced_ids(self):
        prior = header + item() + item("AUDIT-01")
        for replacement in ("", item("AUDIT-02")):
            with self.subTest(replacement=replacement), self.assertRaisesRegex(ValueError, "AUDIT-01: removed work ID"):
                register["check"](header + item() + replacement, prior_register=prior)

    def test_prior_register_allows_reordering_closure_and_new_ids(self):
        prior = header + item() + item("AUDIT-01")
        closed = item(state="Done", finish="Interrupt and resume the original signed round. **Evidence.** [Regression](../tests/test_open_work.py).")
        updated = header + item("AUDIT-01") + closed + item("AUDIT-02")
        changes = []
        counts = register["check"](updated, prior_register=prior, changes=changes)
        self.assertEqual(counts, {"Open": 2, "Done": 1})
        self.assertEqual(changes, [])

    def test_closing_an_unfinished_item_preserves_its_linked_criterion(self):
        criterion = "Run the [cases](../tests/) on Chromium and WebKit."
        evidence = "**Evidence.** [Passing results](../tests/test_open_work.py)."
        for state in ("Open", "Decision", "External"):
            prior = header + item(state=state, finish=criterion + " **Progress.** Chromium passed.")
            with self.subTest(state=state):
                counts = register["check"](header + item(state="Done", finish=criterion + " " + evidence),
                                           prior_register=prior)
                self.assertEqual(counts, {"Done": 1})
            for changed in (criterion.replace(" and WebKit", ""), criterion.replace("../tests/", "../scripts/")):
                with self.subTest(state=state, changed=changed), self.assertRaises(ValueError):
                    register["check"](header + item(state="Done", finish=changed + " " + evidence),
                                      prior_register=prior)

    def test_closure_needs_rendered_evidence_after_the_marker(self):
        criterion = "Pass the [regression](../tests/test_open_work.py) on both engines."
        result = "[Results](../CONTRIBUTING.md)"
        prior = header + item(finish=criterion)
        for suffix in (
            "", result, "**Evidence.**", "**Evidence.** Results pending.",
            "**Evidence.** [This register](open-work.md#core-01)",
            "**Evidence.** `" + result + "`", "**Evidence.** <!-- " + result + " -->",
            "**Evidence.** \\" + result,
            "`**Evidence.**` " + result, "<!-- **Evidence.** --> " + result,
        ):
            with self.subTest(suffix=suffix), self.assertRaises(ValueError):
                register["check"](header + item(state="Done", finish=criterion + " " + suffix),
                                  prior_register=prior)
        # An even pair renders as one literal backslash followed by a real link.
        finish = criterion + " **Evidence.** \\\\" + result
        self.assertEqual(register["check"](header + item(state="Done", finish=finish),
                                          prior_register=prior), {"Done": 1})

    def test_revised_unfinished_scope_is_visible_to_the_reviewer(self):
        before = "Verify the count in Chromium and WebKit."
        for after in ("Verify the count in Chromium.", "Verify the count in Chromium, WebKit and Firefox."):
            changes = []
            with self.subTest(after=after):
                counts = register["check"](header + item(finish=after),
                                           prior_register=header + item(finish=before), changes=changes)
                self.assertEqual(counts, {"Open": 1})
                self.assertEqual(len(changes), 1)
                for expected in ("CORE-01", before, after):
                    self.assertIn(expected, changes[0])

    def test_routine_progress_does_not_change_the_criterion(self):
        before = "Check the receipt on both phones."
        progress = " **Progress.** Android passed. [Report](../tests/test_open_work.py)."
        prior = header + item(state="External", finish=before + progress)
        for after in (before, "Check  the receipt <!-- both devices --> on both phones." + progress,
                      before + " **Progress.** iOS passed."):
            changes = []
            with self.subTest(after=after):
                register["check"](header + item(state="External", finish=after), prior_register=prior,
                                  changes=changes)
                self.assertEqual(changes, [])

    def test_empty_prior_register_cannot_disable_comparison(self):
        with self.assertRaisesRegex(ValueError, "prior register has no work IDs"):
            register["check"](header + item(), prior_register="")

    def test_done_needs_evidence_beyond_another_item(self):
        with self.assertRaisesRegex(ValueError, "evidence link"):
            register["check"](header + item(state="Done", finish="See the [other item](#core-02).") + item("CORE-02"))

    def test_unfinished_gates_reference_existing_work(self):
        for state in ("Open", "Decision", "External"):
            with self.subTest(state=state), self.assertRaisesRegex(ValueError, "unknown related work item"):
                register["check"](header + item(state=state, finish="Record the observation for [qualification](#spec-07)."))

    def test_unfinished_criteria_link_to_existing_cases(self):
        for state in ("Open", "Decision", "External"):
            with self.subTest(state=state):
                register["check"](header + item(state=state, finish="Run the [cases](../tests/)."))
                with self.assertRaisesRegex(ValueError, "missing finish condition reference"):
                    register["check"](header + item(state=state, finish="Run the [cases](missing.md#results)."))

    def test_missing_receipt_file(self):
        with self.assertRaisesRegex(ValueError, "missing evidence file"):
            register["check"](header + item(state="Done", finish="See the [result](missing-result.json)."))

    def test_evidence_with_related_field_trial(self):
        finish = "See the [tests](../tests/test_open_work.py). The [field trial](#core-02) is separate."
        counts = register["check"](header + item(state="Done", finish=finish) + item("CORE-02", "External"))
        self.assertEqual(counts, {"Done": 1, "External": 1})
        with self.assertRaisesRegex(ValueError, "unknown related work item"):
            register["check"](header + item(state="Done", finish=finish))


if __name__ == "__main__":
    unittest.main()
