"""Exercise the public pre-election catalog import and its reference checks."""
import copy
import hashlib
import json
from pathlib import Path
import runpy
import subprocess
import sys
import unittest


ROOT = Path(__file__).resolve().parents[1]
COMMAND = ROOT / "scripts/import_nist_catalog.py"
SOURCE = ROOT / "examples/sv2/exchange/pre-election.json"
READ = runpy.run_path(str(COMMAND))["read_catalog"]


class CatalogImport(unittest.TestCase):
    def setUp(self):
        self.report = json.loads(SOURCE.read_bytes())
        self.election = self.report["Election"][0]
        self.style = self.election["BallotStyle"][0]

    def check_refusal(self, message):
        with self.assertRaisesRegex(ValueError, message):
            READ(json.dumps(self.report).encode())

    def test_import_through_command(self):
        result = json.loads(subprocess.check_output([sys.executable, "-IB", str(COMMAND), str(SOURCE)]))
        self.assertEqual(result["sourceSha256"], hashlib.sha256(SOURCE.read_bytes()).hexdigest())
        self.assertEqual(result["scopeId"], "town")
        self.assertEqual([(u["id"], u["type"], u["parentIds"]) for u in result["units"]],
                         [("town", "town", []), ("east", "ward", ["town"]), ("west", "ward", ["town"])])
        self.assertEqual([(c["id"], c["districtId"], [choice["id"] for choice in c["options"]])
                          for c in result["contests"]],
                         [("parks", "town", ["parks-yes", "parks-no"]),
                          ("library", "east", ["library-yes", "library-no"])])
        self.assertEqual(result["contests"][1]["options"][0]["name"], [["en", "Yes"], ["es", "Sí"]])
        east, west = result["styles"]
        self.assertEqual((east["id"], east["unitIds"], east["content"]),
                         ("east-paper", ["east"], [{"contestId": "library", "optionIds": ["library-no", "library-yes"]},
                                                  {"contestId": "parks", "optionIds": ["parks-yes", "parks-no"]}]))
        self.assertEqual((west["id"], west["unitIds"], west["content"]),
                         ("west-paper", ["west"], [{"contestId": "parks", "optionIds": ["parks-no", "parks-yes"]}]))

    def test_wrong_contest_option(self):
        self.style["OrderedContent"][0]["OrderedContestSelectionIds"][0] = "parks-yes"
        self.check_refusal("unresolved OrderedContestSelectionIds")

    def test_partial_order(self):
        self.style["OrderedContent"][1]["OrderedContestSelectionIds"].pop()
        self.check_refusal("incomplete style option order")

    def test_dangling_unit(self):
        self.style["GpUnitIds"] = ["missing"]
        self.check_refusal("unresolved GpUnitIds")

    def test_unit_cycle(self):
        self.report["GpUnit"][1]["ComposingGpUnitIds"] = ["town"]
        self.check_refusal("cyclic reporting units")

    def test_duplicate_object_identity(self):
        self.election["Contest"][0]["ContestSelection"][0]["@id"] = "library"
        self.check_refusal("duplicate object ID")

    def test_ambiguous_style(self):
        self.style["ExternalIdentifier"].append(copy.deepcopy(self.style["ExternalIdentifier"][0]))
        self.check_refusal("one local-level identifier")

    def test_result_file(self):
        self.report["Status"] = "certified"
        self.check_refusal("pre-election report")

    def test_unsupported_contest(self):
        self.election["Contest"][1]["@type"] = "ElectionResults.CandidateContest"
        self.check_refusal("expected BallotMeasureContest")

    def test_duplicate_input_key(self):
        with self.assertRaisesRegex(ValueError, "duplicate JSON key"):
            READ(b'{"Status":"pre-election","Status":"certified"}')


if __name__ == "__main__":
    unittest.main()
