"""Validate the SafeVote CVR example offline against NIST SP 1500-103 v1.0.3."""
import hashlib
import json
from pathlib import Path
import sys

from jsonschema import Draft4Validator, FormatChecker


SCHEMA_URL = (
    "https://raw.githubusercontent.com/usnistgov/CastVoteRecords/"
    "4f4ca2ba2a5c558e71de2f395b949bcd74f9bb9d/NIST_V0_cast_vote_records.json"
)
SCHEMA_SHA256 = "f1b037e6303450b451dcf5c7a0db2ab025c5869376242ed772cb4f05b1944e89"

if len(sys.argv) != 2:
    raise SystemExit(f"Supply the local schema downloaded from {SCHEMA_URL}")
schema = Path(sys.argv[1]).read_bytes()
if hashlib.sha256(schema).hexdigest() != SCHEMA_SHA256:
    raise SystemExit("Expected the pinned NIST SP 1500-103 v1.0.3 JSON schema")

fixture = Path(__file__).resolve().parents[1] / "examples/sv2/exchange/cvr.json"
formats = FormatChecker()
if "date-time" not in formats.checkers:
    raise SystemExit("Install jsonschema[format]==4.25.1 to check GeneratedDate")
validator = Draft4Validator(json.loads(schema), format_checker=formats)
report = json.loads(fixture.read_bytes())
validator.validate(report)

# A string and an integer can look alike on a ballot. The official schema
# must descend through the signed export's CVR, snapshot, contest and selection.
positions = (
    position
    for ballot in report["CVR"]
    for snapshot in ballot["CVRSnapshot"]
    for contest in snapshot.get("CVRContest", [])
    for selection in contest.get("CVRContestSelection", [])
    for position in selection["SelectionPosition"]
)
position = next(positions, None)
if position is None:
    raise SystemExit("Expected a ballot selection position in the CVR example")
position["NumberVotes"] = str(position["NumberVotes"])
if validator.is_valid(report):
    raise SystemExit("NIST schema accepted a text NumberVotes in the ballot selection")
print("NIST CVR v1.0.3 accepts the example and rejects a text NumberVotes.")
