"""Replay a signed ballot-slot conflict through the private two-source prompts."""
import base64
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

from dispute_terminal_driver import ROOT, read_report


class SourceTerminalTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixture = """
import {disputeBranches} from "./tests/dispute-branches.ts";
const {pins, pair} = await disputeBranches();
console.log(JSON.stringify({pin:pins.definition,code:pins.election,
  position:pair.position,revision:pair.revision,tracker:pair.tracker.toString("hex"),
  admission:pair.admission.toString("base64"),fork:pair.fork.toString("base64")}));
"""
        cls.data = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", fixture], cwd=ROOT))
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        cls.root = Path(temp.name)
        cls.admission, cls.fork = cls.root / "saved-admission", cls.root / "forked-final"
        cls.admission.write_bytes(base64.b64decode(cls.data["admission"]))
        cls.fork.write_bytes(base64.b64decode(cls.data["fork"]))
        cls.bad = cls.root / "damaged-final"
        cls.bad.write_bytes(b"invalid-final")

    def reader(self, first, second, *, private=False, data=None, admission=None):
        return read_report(self, self.data if data is None else data, admission or self.admission,
                           [(b"first SVT1 (blank if unavailable): ", first),
                            (b"second SVT1 (blank if unavailable): ", second)],
                           ["--two-sources", *(["--private"] if private else [])])

    def expected(self, first, second, private=False):
        expected = {"definitionPin": self.data["pin"], "electionCode": self.data["code"],
                    "sources": [first, second], "agreement": {"status": "unavailable"}}
        if private and any(row["status"] == "verified" for row in (first, second)):
            expected["admissionSha256"] = hashlib.sha256(self.admission.read_bytes()).hexdigest()
        return expected

    def test_peer_failure_preserves_verified_conflict(self):
        for other, status in [(self.bad, {"status": "invalid", "reason": "invalid-wire"}),
                              ("", {"status": "unavailable"}),
                              (self.root / "missing-final", {"status": "unavailable"})]:
            for private in (False, True):
                verified = {"status": "verified", "history": "divergent", "ballot": "slot-conflict"}
                if private:
                    verified.update(firstDifference=7,
                                    finalSha256=hashlib.sha256(self.fork.read_bytes()).hexdigest())
                for files, sides in [((self.fork, other), (verified, status)),
                                     ((other, self.fork), (status, verified))]:
                    with self.subTest(files=files, private=private):
                        code, output = self.reader(*files, private=private)
                        self.assertEqual(code, 0, output)
                        self.assertEqual(json.loads(output), self.expected(*sides, private=private))

    def test_empty_and_oversize_source(self):
        empty, oversized = self.root / "empty-final", self.root / "too-large-final"
        empty.touch()
        with oversized.open("wb") as out:
            out.truncate(16 * 1024 * 1024 + 1)
        status, output = self.reader(empty, oversized, private=True)
        self.assertEqual(status, 0, output)
        self.assertEqual(json.loads(output), self.expected(
            {"status": "invalid", "reason": "invalid-wire"}, {"status": "unavailable"}, private=True))

    def test_invalid_shared_input(self):
        status, output = self.reader(self.fork, "", private=True,
                                     data={**self.data, "revision": self.data["revision"] + 1})
        self.assertEqual((status, output), (1, b"refuse row.missing\n"))
        status, output = self.reader("", self.fork, private=True, admission=self.bad)
        self.assertEqual((status, output), (1, b"refuse invalid-wire\n"))


if __name__ == "__main__":
    unittest.main()
