"""Exercise the private terminal reader using a public, signed election fixture."""
import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import pty
import select
import subprocess
import sys
import termios
import tempfile
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts/check-admission-dispute.py"
spec = importlib.util.spec_from_file_location("terminal_dispute", SCRIPT)
terminal_dispute = importlib.util.module_from_spec(spec)
spec.loader.exec_module(terminal_dispute)


class DisputeTerminalTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Only these public fixture files are used to exercise the path prompts.
        snippet = """
import {disputeDistricts} from "./tests/dispute-districts.ts";
const {pin,code,position,tracker,revision,admission,final} = disputeDistricts();
console.log(JSON.stringify({pin,code,position,tracker:tracker.toString("hex"),revision,
                            admission:admission.toString("base64"),final:final.toString("base64")}));
"""
        cls.data = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", snippet], cwd=ROOT))
        cls.dir = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.dir.cleanup)
        for name in ("admission", "final"):
            Path(cls.dir.name, name).write_bytes(base64.b64decode(cls.data[name]))

    def reader(self, final, flags=()):
        master, slave = pty.openpty()
        self.addCleanup(os.close, master)
        args = [sys.executable, str(SCRIPT), self.data["pin"], self.data["code"], *flags]
        try:
            proc = subprocess.Popen(args, stdin=slave, stderr=slave, stdout=subprocess.PIPE,
                                    start_new_session=True)
        finally:
            os.close(slave)
        try:
            admission = Path(self.dir.name, "admission")
            dialogue = b""
            for label, value in [
                (b"entry is 0): ", self.data["position"]), (b"hex digits): ", self.data["tracker"]),
                (b"revision: ", self.data["revision"]), (b"SVA1: ", admission), (b"SVT1: ", final),
            ]:
                while label not in dialogue:
                    self.assertTrue(select.select([master], [], [], 15)[0], "missing prompt")
                    dialogue += os.read(master, 4096)
                self.assertFalse(termios.tcgetattr(master)[3] & termios.ECHO)
                os.write(master, (str(value) + "\n").encode())
            proc.wait(timeout=60)
            # A visible selector or path must never appear among the prompts.
            for secret in [self.data["tracker"], str(admission), str(final)]:
                self.assertNotIn(secret.encode(), dialogue)
            return proc.returncode, proc.stdout.read()
        finally:
            proc.kill()
            proc.wait()
            proc.stdout.close()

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
