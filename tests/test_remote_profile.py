import copy
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

from remote_fixture import Election, Q, ROOT, coin, path, scalar, sha, tag, word

CLI = ROOT / ".lake/build/bin/safevote"


class ProfileTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.temp.cleanup)
        cls.e = Election(Path(cls.temp.name))
        cls.bodies = cls.e.build()

    def check(self, op, body, error=None):
        request = self.e.request(op, body)
        p = subprocess.run([CLI], input=json.dumps(request).encode(), capture_output=True)
        out = json.loads(p.stdout)
        self.assertEqual((p.returncode, out.get("error")), (int(error is not None), error), out)
        return out.get("result")

    def test_ordinary_replacement_and_empty(self):
        for bodies, yes, turnout in [(self.bodies, 1, 2), (self.e.build([]), 0, 0)]:
            for op, body in bodies.items():
                result = self.check(op, body)
                if op == "remote-result":
                    self.assertEqual((result["yes"], result["turnout"]), (yes, turnout))
                if op == "remote-receipt":
                    self.assertEqual(result["status"], "in-close")

    def test_admission_evidence(self):
        op = "remote-receipt"
        for n in (1, 2, 3, 7, 9, 256):
            entries = [sha(word(i)) for i in range(n)]
            cp, _ = self.e.checkpoint("close", entries)
            for i in {0, n // 2, n - 1}:
                ack = self.e.sign(1, tag("receipt", self.e.pin, word(i), entries[i]))
                rec = [str(i), entries[i].hex(), ack]
                proof = [entries[i].hex(), path(entries, i)]
                self.assertEqual(self.check(op, [rec, cp, proof])["status"], "in-close")
                self.check(op, [rec, cp, []], "inclusion-proof-needed")
                bad = [proof[0], proof[1] + ["00" * 32]]
                self.check(op, [rec, cp, bad], "collection-limit" if len(bad[1]) > 8 else "invalid-inclusion-proof")
        rec, cp, proof = self.bodies[op]
        other = sha(b"different entry")
        bad = [rec[0], other.hex(), self.e.sign(1, tag("receipt", self.e.pin, word(0), other))]
        self.assertEqual(self.check(op, [bad, cp, proof])["status"], "slot-conflict")
        self.check(op, [[rec[0], other.hex(), rec[2]], cp, proof], "invalid-intake-receipt")
        for phase, status in [("close", "outside-close"), ("snapshot", "awaiting-publication")]:
            empty, _ = self.e.checkpoint(phase, [])
            self.assertEqual(self.check(op, [rec, empty, []])["status"], status)
        self.check(op, [rec, cp, ["00" * 32, proof[1]]], "invalid-inclusion-proof")

    def test_history_and_quorums(self):
        old, new, entries = self.bodies["remote-prefix"]
        split, _ = self.e.checkpoint("snapshot", [sha(b"another history")])
        self.check("remote-prefix", [split, new, entries], "inconsistent-history")
        closed, _ = self.e.checkpoint("close", [bytes.fromhex(entries[0])])
        self.check("remote-prefix", [closed, new, entries], "inconsistent-history")
        for signatures in [new[3][:2], [new[3][0]] * 3, [["4", new[3][0][1]]] + new[3][1:],
                           [[new[3][0][0], "ff" * 256]] + new[3][1:]]:
            self.check("remote-prefix", [old, new[:3]+[signatures], entries], "checkpoint-quorum")
        self.check("remote-prefix", [old, ["snapshot"] + new[1:], entries], "checkpoint-quorum")
        r, data, ss = self.bodies["remote-result"]
        self.check("remote-result", [r, data, ss[:2]], "result-quorum")
        self.check("remote-result", [r, data, r[3]], "result-quorum")
        wrong = copy.deepcopy(data)
        wrong[2] = "0"
        self.check("remote-result", [r, wrong, ss], "invalid-tally-decryption")
        wrong[2] = "3"
        self.check("remote-result", [r, wrong, ss], "invalid-turnout")

    def test_reconciliation(self):
        op = "remote-private-audit"
        cp, data, roll, rows, pad = self.bodies[op]
        self.check(op, [cp, data, roll, rows[:-1], pad], "admissions-mismatch")
        self.check(op, [cp, data, roll[::-1], rows, pad], "roll-mismatch")
        self.check(op, [cp, data, roll, rows, scalar(0).hex()], "effective-aggregate-mismatch")
        self.check(op, [cp, data, roll, rows, scalar(Q).hex()], "effective-aggregate-mismatch")
        for field, error in [(4, "invalid-authorization"), (5, "invalid-intake-receipt")]:
            changed = copy.deepcopy(rows)
            changed[0][field] = "00" * 256
            self.check(op, [cp, data, roll, changed, pad], error)
        # Correctly decrypted and signed, but formed from the superseded vote.
        close = tag("close", self.e.pin, word(3), bytes.fromhex(cp[2]))
        alternate, sigs = self.e.result(close, [rows[1][3], rows[2][3]], int(pad, 16), 0)
        self.assertEqual(self.check("remote-result", [cp, alternate, sigs])["yes"], 0)
        self.check(op, [cp, alternate, roll, rows, pad], "effective-aggregate-mismatch")
        for votes, err in [([(self.e.handles[0], 1, 1), (self.e.handles[0], 1, 0)], "duplicate-authorization"),
                           ([(sha(b"outsider"), 1, 1)], "ineligible-authorization")]:
            self.check(op, self.e.build(votes)[op], err)
        # Sign an invalid proof into the log without changing its encrypted plaintext.
        ballot = copy.deepcopy(rows[0][3])
        ballot[1][0] = scalar(Q).hex()
        row, entry = self.e.opening(self.e.handles[0], 1, ballot, 0)
        short, digest = self.e.checkpoint("close", [entry])
        result, _ = self.e.result(digest, [ballot], int(pad, 16), 1)
        self.check(op, [short, result, roll, [row], pad], "invalid-binary-proof")

    def test_preparation_and_opening(self):
        for vote in ("yes", "no"):
            n, w, c, v = [scalar(coin()).hex() for _ in range(4)]
            b = self.check("remote-prepare", [vote, n, w, [c, v]])["ballot"]
            self.assertEqual(self.check("remote-challenge", [b, vote, n])["status"], "challenge-matches")
            self.check("remote-challenge", [b, "no" if vote == "yes" else "yes", n], "opening-mismatch")
            self.check("remote-prepare", [vote, scalar(0).hex(), w, [c, v]], "invalid-randomness")
            python_ballot, python_nonce = self.e.ballot(int(vote == "yes"))
            self.check("remote-challenge", [python_ballot, vote, scalar(python_nonce).hex()])
        req = self.e.request("remote-result", self.bodies["remote-result"])
        req[2][0] = "00" * 32
        out = subprocess.run([CLI], input=json.dumps(req).encode(), capture_output=True)
        self.assertEqual(json.loads(out.stdout)["error"], "election-pin-mismatch")


if __name__ == "__main__":
    unittest.main(verbosity=2)
