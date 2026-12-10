"""Command boundaries and bounded JSON input for the Format 1 reference reader."""
import json
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / ".lake/build/bin/safevote"
REFERENCE = ROOT / ".lake/build/bin/safevote-reference"
SAMPLE = ROOT / "examples/box-1"


class ReferenceCliTests(unittest.TestCase):
    def cli_bytes(self, data, *args):
        run = subprocess.run([REFERENCE, *args], input=data, capture_output=True)
        self.assertEqual(run.stderr, b"")
        response = json.loads(run.stdout)
        self.assertEqual(response["version"], 1)
        self.assertEqual(run.returncode, 0 if response["ok"] else 1)
        return response

    def refused(self, data, code):
        self.assertEqual(self.cli_bytes(data), {"version": 1, "ok": False, "error": code})

    def test_diagnostics_are_separate(self):
        for args in (["cbor", "lines"], ["log"], ["ballot-header"]):
            for binary in (CLI, REFERENCE):
                with self.subTest(binary=binary.name, args=args):
                    result = subprocess.run([binary, *args], input=b"", capture_output=True)
                    self.assertEqual(result.returncode, 1)
                    if binary == CLI:
                        self.assertEqual(result.stdout, b"refuse invalid-arguments\n")
                    else:
                        self.assertEqual(json.loads(result.stdout)["error"], "invalid-arguments")
        for args in ([], ["private-box"], ["recount", "00" * 32], ["verify-tally"]):
            with self.subTest(args=args):
                result = subprocess.run([CLI.with_name("safevote-diagnostics"), *args],
                                        input=b"", capture_output=True)
                self.assertEqual(result.returncode, 1)
                self.assertEqual(result.stdout, b"refuse invalid-arguments\n")

    def test_retired_operations(self):
        for name in ("tally", "helios-product", "eg-context", "remote-last-authorized-model",
                     "box-recount", "remote-receipt", "remote-prefix", "remote-result",
                     "remote-private-audit", "remote-prepare", "remote-challenge"):
            with self.subTest(operation=name):
                request = json.dumps(["safevote-1", name, [], []]).encode()
                self.refused(request, "unknown-operation")

    def test_receipt_argument_rejected(self):
        # A harmless placeholder exercises the old route without putting a
        # real receipt into process listings. Reject it before reading a record.
        run = subprocess.run([REFERENCE, "recount", "00" * 32, "[]"], input=b"", capture_output=True)
        self.assertEqual(run.returncode, 1)
        self.assertEqual(json.loads(run.stdout),
                         {"version": 1, "ok": False, "error": "invalid-arguments"})

    def test_sample_recount(self):
        pin = (SAMPLE / "fingerprint.txt").read_text().strip()
        record = (SAMPLE / "record.ndjson").read_bytes()
        expected = json.loads((SAMPLE / "expected.json").read_bytes())
        self.assertEqual(expected["receipt"], "superseded")
        for status in ("not-requested", "counted", "superseded"):
            with self.subTest(receipt=status):
                if status == "not-requested":
                    reply = self.cli_bytes(record, "recount", pin)
                else:
                    ticket = (SAMPLE / f"{status}.json").read_bytes()
                    reply = self.cli_bytes(ticket + record, "recount-with-receipt", pin)
                self.assertEqual(reply["result"], {**expected, "receipt": status})

    def test_streamed_row_limit(self):
        pin = (SAMPLE / "fingerprint.txt").read_text().strip()
        with (SAMPLE / "record.ndjson").open("rb") as record:
            at_limit = next(record) + bytes(1 << 20)
        for tail, code in ((b"\n", "invalid-wire"), (b"", "truncated-record"),
                           (b"x", "request-limit")):
            with self.subTest(tail=tail):
                reply = self.cli_bytes(at_limit + tail, "recount", pin)
                self.assertEqual(reply, {"version": 1, "ok": False, "error": code})

    def test_public_checks(self):
        pin = (SAMPLE / "fingerprint.txt").read_text().strip()
        with (SAMPLE / "record.ndjson").open("rb") as record:
            tag, config = json.loads(next(record))
            self.assertEqual(tag, "sv-box-1")
            _, envelope, receipt = next(row for row in map(json.loads, record) if row[0] == "cast")
        trust = [pin, config]
        for operation, body in (("box-envelope", envelope), ("box-receipt", receipt)):
            with self.subTest(operation=operation):
                request = json.dumps(["safevote-1", operation, trust, body]).encode()
                result = self.cli_bytes(request)["result"]
                self.assertEqual(result["check"], operation)
                self.assertEqual(result["electionPin"], pin)
                self.assertEqual(result["tracker"], receipt[3])

        # The final byte of an otherwise valid request may sit exactly at the limit.
        config_request = json.dumps(["safevote-1", "box-config", trust, []]).encode()
        at_limit = config_request.rjust(1 << 20)
        result = self.cli_bytes(at_limit)["result"]
        self.assertEqual(result["check"], "box-config")
        self.assertEqual(result["electionPin"], pin)
        self.refused(at_limit + b" ", "request-limit")
        self.refused(config_request + b"[]", "invalid-wire")

    def test_wire_limits(self):
        for data in (b'', b'[]x', b'{}', b'["a",]', b'["unterminated', br'"\u0061"',
                     b'\xff', b'["a\x00b"]', b'[1e90000]'):
            with self.subTest(data=data):
                self.refused(data, "invalid-wire")
        self.refused(b'["other","box-config",[],[]]', "unknown-version")
        self.refused(b'["safevote-1",[],[],[]]', "unknown-operation")
        self.refused(b'[' * 12 + b']' * 12, "invalid-wire")
        self.refused(b'[' * 13 + b']' * 13, "depth-limit")
        for size, error in ((617, "unknown-operation"), (618, "token-limit")):
            request = json.dumps(["safevote-1", "x" * size, [], []]).encode()
            self.refused(request, error)


if __name__ == "__main__":
    unittest.main(verbosity=2)
