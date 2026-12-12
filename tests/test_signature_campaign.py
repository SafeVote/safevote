"""Exercise the SIG-05 report checker without running signature verification."""
from pathlib import Path
import runpy
import unittest


ROOT = Path(__file__).resolve().parents[1]
CHECK = runpy.run_path(str(ROOT / "scripts/check-signature-campaign.py"))["check"]
HEADER = "Node v24.24.0 with OpenSSL 3.5.10, seed 1"
TARGETS = (
    "slh-dsa-sha2-128s",
    "slh-dsa-sha2-256s",
    "mldsa44-ecdsa-p256-sha256",
    "mldsa65-ecdsa-p256-sha512",
    "mldsa87-ecdsa-p384-sha512",
    "mldsa87-ecdsa-p521-sha512",
)
# This summary and these surrounding lines are taken from the actual runner.
ROW = "slh-dsa-sha2-128s: 100,000 cases in 69.6 s, 17,385 accepted and 82,615 refused by both, 0 differences"
SUCCESS = "Lean gives every published answer, every known answer and agrees with Node."
ROWS = [ROW.replace(TARGETS[0], target, 1) for target in TARGETS]


def report(rows, footer=SUCCESS):
    return "\n".join([
        HEADER,
        "slhdsa-acvp.txt.gz: 56 published answers, Node asked about 28",
        "  refused   a context of 256 bytes",
        "slh-dsa-sha2-128s: 8 cases with known answers",
        *rows,
        footer,
    ]) + "\n"


class CampaignTest(unittest.TestCase):
    def test_complete_with_and_without_details(self):
        CHECK(report(ROWS))
        CHECK(report([ROWS[0], "  context bit: 0 accepted, 4,421 refused",
                      "  40 signatures of Node were edited", *ROWS[1:]]))

    def test_all_six_targets_required_exactly_once(self):
        for rows in (ROWS[1:], ROWS[:-1], [*ROWS, ROW], [*ROWS, ROW.replace(TARGETS[0], "ed25519")]):
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                CHECK(report(rows))

    def test_rejects_incorrect_verdicts_and_partial_comparisons(self):
        for before, after in (
            ("100,000 cases", "600 cases"), ("0 differences", "1 differences"),
            ("17,385", "17,384"), ("17,385", "173,85"),
            ("17,385 accepted and 82,615 refused", "0 accepted and 100,000 refused"),
            ("17,385 accepted and 82,615 refused", "100,000 accepted and 0 refused"),
            ("17,385 accepted and 82,615 refused by both, ", ""),
        ):
            with self.subTest(after=after), self.assertRaises(ValueError):
                CHECK(report([ROW.replace(before, after), *ROWS[1:]]))

    def test_refuses_skips_failures_truncation_and_combined_runs(self):
        for prior in (
            "NOT COMPARED WITH NODE slh-dsa-sha2-128s: left out by --without. Its published cases ran; its known cases and its fuzz campaign did not.",
            "FAILED slh-dsa-sha2-128s: Lean says 1, Node 0", "2 failures",
            "Lean gives every published answer. Node was not asked about the targets above.",
            HEADER, SUCCESS,
        ):
            with self.subTest(prior=prior), self.assertRaises(ValueError):
                CHECK(report([*ROWS, prior]))
        for footer in ("", "Lean gives every published answer. Node was not asked about the targets above."):
            with self.subTest(footer=footer), self.assertRaises(ValueError):
                CHECK(report(ROWS, footer))
        with self.assertRaises(ValueError):
            CHECK(report(ROWS).removeprefix(HEADER + "\n"))


if __name__ == "__main__":
    unittest.main()
