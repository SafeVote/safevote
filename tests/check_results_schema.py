"""Validate the exact public example against a local copy of NIST ERR 2.0.3."""
import hashlib
import json
from pathlib import Path
import sys

from jsonschema import Draft4Validator, FormatChecker


schema = Path(sys.argv[1]).read_bytes()
if hashlib.sha256(schema).hexdigest() != "55c1c6382bf5ba369ae05d58c3f4bab6b487a2e8c01720ee87209b9a85e5d3db":
    raise SystemExit("Expected the pinned NIST ERR v2.0.3 JSON schema")
fixture = Path(__file__).resolve().parents[1] / "examples/sv2/exchange/results-library.json"
validator = Draft4Validator(json.loads(schema), format_checker=FormatChecker())
report = json.loads(fixture.read_bytes())
validator.validate(report)
# Ensure the official schema actually descends into the nested results.
count = report["Election"][0]["Contest"][0]["ContestSelection"][0]["VoteCounts"][0]
count["Count"] = "0"
if validator.is_valid(report):
    raise SystemExit("NIST schema accepted a text vote count")
print("NIST ERR v2.0.3 accepts the results fixture and rejects the changed count type.")
