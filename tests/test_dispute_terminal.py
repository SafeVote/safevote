"""Exercise the private terminal reader using a public, signed election fixture."""
import base64
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch


from dispute_terminal_driver import ROOT, SCRIPT, read_report
spec = importlib.util.spec_from_file_location("terminal_dispute", SCRIPT)
terminal_dispute = importlib.util.module_from_spec(spec)
spec.loader.exec_module(terminal_dispute)


def fixture(mode):
    return json.loads(subprocess.check_output(
        ["node", "tests/dispute-terminal-fixture.ts", mode], cwd=ROOT))


class DisputeTerminalTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Only these public fixture files are used to exercise the path prompts.
        cls.data = fixture("ordinary")
        cls.dir = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.dir.cleanup)
        for name in ("admission", "final"):
            Path(cls.dir.name, name).write_bytes(base64.b64decode(cls.data[name]))

    def reader(self, final, flags=()):
        return read_report(self, self.data, Path(self.dir.name, "admission"), [(b"SVT1: ", final)], flags)

    def test_standard_report(self):
        status, reply = self.reader(Path(self.dir.name, "final"))
        self.assertEqual(status, 0)
        self.assertEqual(json.loads(reply), {
            "definitionPin": self.data["pin"], "electionCode": self.data["code"],
            "history": "consistent", "ballot": "counted",
        })

    def test_private_report(self):
        final = Path(self.dir.name, "final")
        status, reply = self.reader(final, ["--private"])
        self.assertEqual(status, 0)
        self.assertEqual(json.loads(reply), {
            "definitionPin": self.data["pin"], "electionCode": self.data["code"],
            "history": "consistent", "ballot": "counted", "firstDifference": None,
            "admissionSha256": hashlib.sha256(base64.b64decode(self.data["admission"])).hexdigest(),
            "finalSha256": hashlib.sha256(final.read_bytes()).hexdigest(),
        })

    def test_amended_report(self):
        # East's signed revision remains selected even after losing every part.
        data = fixture("amended")
        admission, final = [Path(self.dir.name, "amended-" + key) for key in ("admission", "final")]
        admission.write_bytes(base64.b64decode(data["admission"]))
        final.write_bytes(base64.b64decode(data["final"]))
        expected = {"definitionPin": data["pin"], "electionCode": data["code"],
                    "history": "consistent", "ballot": "selected"}
        for private in (False, True):
            with self.subTest(private=private):
                flags = ["--amended"]
                if private:
                    flags.append("--private")
                    expected.update(firstDifference=None,
                                    admissionSha256=hashlib.sha256(admission.read_bytes()).hexdigest(),
                                    finalSha256=hashlib.sha256(final.read_bytes()).hexdigest())
                status, reply = read_report(self, data, admission, [(b"SVX1: ", final)], flags)
                self.assertEqual(status, 0, reply)
                self.assertEqual(json.loads(reply), expected)
        status, reply = read_report(self, {**data, "revision": 2}, admission, [(b"SVX1: ", final)],
                                    ["--amended", "--private"])
        self.assertEqual((status, reply), (1, b"refuse row.missing\n"))

    def test_amended_is_one_source_only(self):
        for flags in (["--two-sources", "--amended"], ["--amended", "--two-sources"],
                      ["--private", "--amended"], ["--amended", "--amended"]):
            with self.subTest(flags=flags), self.assertRaisesRegex(SystemExit, "^Usage:"):
                terminal_dispute.main([self.data["pin"], self.data["code"], *flags])

    def test_one_source_projection(self):
        args = [self.data["pin"], self.data["code"]]
        report = {"definitionPin": args[0], "electionCode": args[1],
                  "history": "consistent", "ballot": "selected"}
        encoded = json.dumps(report).encode()
        for wrong in (encoded.replace(b"selected", b"counted"),
                      encoded.replace(b"selected", b"unknown"),
                      encoded + b"\n\n",
                      encoded.replace(args[0].encode(), args[1].encode()),
                      b'{"firstDifference":null,' + encoded[1:],
                      b'{"ballot":"counted",' + encoded[1:]):
            with self.subTest(reply=wrong), self.assertRaises(ValueError):
                terminal_dispute.check_report(wrong, args, True)
        with self.assertRaises(ValueError):
            terminal_dispute.check_report(encoded, args, False)
        private = dict(report, admissionSha256="a" * 64, finalSha256="b" * 64, firstDifference=None)
        for wrong in (report, dict(private, finalSha256="xyz"), dict(private, firstDifference=0),
                      dict(private, history="divergent", firstDifference=False)):
            with self.subTest(private=wrong), self.assertRaises(ValueError):
                terminal_dispute.check_report(json.dumps(wrong).encode(), [*args, "--private"], True)

    def test_bad_packets(self):
        original = Path(self.dir.name, "final").read_bytes()
        final = Path(self.dir.name, "damaged")
        for damaged in (b"junk", original[:-1]):
            with self.subTest(size=len(damaged)):
                final.write_bytes(damaged)
                status, reply = self.reader(final, ["--private"])
                self.assertEqual(status, 1)
                self.assertRegex(reply, rb"^refuse [a-z.-]+\n\Z")

    def test_reject_empty_and_oversize_before_verification(self):
        path = Path(self.dir.name, "wrong-size")
        for size in (0, terminal_dispute.LIMIT + 1):
            with self.subTest(size=size):
                with path.open("wb") as out:
                    out.truncate(size)
                with patch("getpass.getpass", return_value=str(path)):
                    with self.assertRaises(ValueError):
                        terminal_dispute.packet("Packet: ")

    def test_reject_pipe_input(self):
        result = subprocess.run([sys.executable, str(SCRIPT), self.data["pin"], self.data["code"]],
                                input=b"", capture_output=True)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, b"")
        self.assertEqual(result.stderr, b"A private terminal is required.\n")

    def test_broken_verifier_pipe(self):
        # The child exits successfully without reading any input.
        with patch.object(terminal_dispute, "VERIFIER", "/usr/bin/true"):
            with self.assertRaises(OSError):
                terminal_dispute.verify([], [bytes(4 * 1024 * 1024)])


if __name__ == "__main__":
    unittest.main()
