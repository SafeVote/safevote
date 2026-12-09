"""Private, synthetic cross-channel replay. No cryptographic or public box artifacts."""
import copy
import hashlib
import itertools
import json
import os
from pathlib import Path
import shutil
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
DEMO = json.loads((ROOT / "tests/reconcile.json").read_text())
LAKE = os.environ.get("LAKE") or shutil.which("lake") or str(Path.home() / ".elan/bin/lake")
ENV = dict(os.environ, LEAN_PATH=subprocess.check_output(
    [LAKE, "env", "printenv", "LEAN_PATH"], cwd=ROOT, text=True).strip())
LEAN = subprocess.check_output([LAKE, "env", "which", "lean"], cwd=ROOT, text=True).strip()


def encode(value):
    return json.dumps(value, separators=(",", ":")).encode()


def commitments(case):
    def digest(label, value):
        return hashlib.sha256(b"SafeVote/reconcile-1/" + label + b"\0" + encode(value)).hexdigest()
    plan = digest(b"plan", case[1])
    inventory = digest(b"inventory", [plan, case[2]])
    adjudication = digest(b"adjudication", [inventory, case[3]])
    return [plan, inventory, adjudication]


def invoke(data, *args):
    p = subprocess.run([LEAN, "--run", "ReconcileMain.lean", *args], cwd=ROOT, env=ENV,
                       input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=15)
    if p.returncode not in (0, 1) or not p.stdout:
        raise AssertionError(p.stderr.decode())
    out = json.loads(p.stdout)
    if p.returncode != int(not out["ok"]):
        raise AssertionError(out)
    return out


def checked(case, pins=None):
    return invoke(encode(case), "check", *(pins or commitments(case)))


class Reconcile(unittest.TestCase):
    def reject(self, case, error, pins=None):
        self.assertEqual(checked(case, pins), {"version": 1, "ok": False, "error": error})

    def test_complete_private_dispositions(self):
        expected = [
            ["a-latest", "effective", "a-latest"],
            ["a-delayed", "superseded", "a-latest"],
            ["a-old", "superseded", "a-latest"],
            ["b-mail", "channel-precedence", "b-desk"],
            ["b-backup", "channel-precedence", "b-desk"],
            ["b-desk", "effective", "b-desk"],
            ["c-hold", "effective", "c-hold"],
            ["d-hold", "provisional-rejected", None],
        ]
        result = checked(DEMO)["result"]
        self.assertEqual(result["effective"], ["a-latest", "b-desk", "c-hold"])
        self.assertEqual(result["decisions"], expected)
        self.assertEqual(result["check"], "private-reconciliation")
        self.assertNotIn(b"person-", encode(result))
        self.assertNotIn(b"old-key", encode(result))
        case = copy.deepcopy(DEMO)
        case[2].reverse()
        case[3].reverse()
        self.assertEqual(checked(case)["result"]["decisions"], expected[::-1])

    def test_every_channel_pair_in_both_orders(self):
        case = copy.deepcopy(DEMO)
        plan = case[1]
        plan[6], plan[7], case[2], case[3] = [], [], [], []
        pairs = list(itertools.permutations(plan[4], 2))
        for i, pair in enumerate(pairs):
            person = f"person-{i}"
            plan[6].append([person, "north", "style-n", "eligible"])
            for j, channel in enumerate(pair):
                label, token = f"r{i}-{j}", f"grant{i}-{j}"
                plan[7].append([token, person, channel, "100", "200"])
                case[2].append(["demo-1", label, person, "north", "style-n", channel, token,
                                "100", str(10 + j), str(110 + j)])
                if channel == "provisional":
                    case[3].extend([["demo-1", label, person, name, "accept", "reviewed"]
                                    for name in plan[5][:2]])
        for order in [plan[4], list(reversed(plan[4]))]:
            plan[4] = order
            expected = [f"r{i}-{int(order.index(a)>order.index(b))}"
                        for i, (a, b) in enumerate(pairs)]
            result = checked(case)["result"]
            self.assertEqual(result["effective"], expected)
            self.assertEqual(len(result["decisions"]), len(pairs) * 2)
            self.assertTrue(all(d[1] == "effective" if d[0] in expected
                                else d[1] == "channel-precedence" for d in result["decisions"]))

    def test_rotation_cutoff_and_idle_replacement(self):
        case = copy.deepcopy(DEMO)
        case[2] = [case[2][2]]
        case[3] = []
        self.assertEqual(checked(case)["result"]["effective"], ["a-old"])
        case[2][0][9] = "140"
        self.reject(case, "wrong-or-inactive-credential")
        case[2][0] = list(DEMO[2][0])
        case[2][0][9] = "140"
        self.assertEqual(checked(case)["result"]["effective"], ["a-latest"])
        case[2][0][9] = "139"
        self.reject(case, "wrong-or-inactive-credential")
        case[2][0][9] = "200"
        self.reject(case, "outside-window")
        case[2] = []
        self.assertEqual(checked(case)["result"]["effective"], [])

    def test_eligibility_and_authorization_conflicts(self):
        for field, bad, error in [
            (0, "other", "wrong-election"), (1, "b-mail", "duplicate-return"),
            (2, "unknown", "ineligible-person"), (2, "person-e", "ineligible-person"),
            (2, "person-d", "wrong-or-inactive-credential"),
            (3, "south", "wrong-district-or-style"), (4, "style-s", "wrong-district-or-style"),
            (5, "mail", "wrong-or-inactive-credential"), (5, "other", "unknown-channel"),
            (6, "other-key", "wrong-or-inactive-credential"), (7, "100", "wrong-or-inactive-credential"),
            (8, "1", "conflicting-authorization"), (8, "0", "invalid-serial"),
            (8, "4294967296", "invalid-serial"), (8, "01", "invalid-decimal"),
            (9, "99", "outside-window"),
        ]:
            with self.subTest(field=field, bad=bad):
                case = copy.deepcopy(DEMO)
                case[2][0][field] = bad
                self.reject(case, error)

    def test_registry_integrity(self):
        for idx, new, error in [
            (4, ["mail", "mail", "remote", "backup", "provisional"], "invalid-precedence"),
            (5, ["review-east", "review-east"], "invalid-reviewers"),
            (6, DEMO[1][6] + [DEMO[1][6][0]], "duplicate-elector"),
            (7, DEMO[1][7] + [["old-key", "person-b", "mail", "100", "101"]], "reused-credential"),
            (7, DEMO[1][7] + [["overlap", "person-a", "remote", "139", "141"]], "overlapping-credential"),
        ]:
            case = copy.deepcopy(DEMO)
            case[1][idx] = new
            self.reject(case, error)

    def test_adjudication_is_independent(self):
        for field, bad, error in [
            (0, "wrong", "unmatched-review"), (1, "a-latest", "unmatched-review"),
            (2, "person-b", "unmatched-review"), (3, "rogue", "unauthorized-review"),
            (3, "review-west", "duplicate-review"), (4, "reject", "conflicting-review"),
            (4, "hold", "unknown-verdict"), (5, "", "unauthorized-review"),
        ]:
            case = copy.deepcopy(DEMO)
            case[3][0][field] = bad
            self.reject(case, error)
        case = copy.deepcopy(DEMO)
        case[3].pop()
        self.reject(case, "pending-review")
        case = copy.deepcopy(DEMO)
        case[3].append(["demo-1", "c-hold", "person-c", "review-north", "accept", "ok"])
        self.reject(case, "excess-reviews")

    def test_independent_pin_chain_detects_omissions_and_policy_substitution(self):
        pins = commitments(DEMO)
        self.assertEqual(invoke(encode(DEMO), "pins")["result"],
                         dict(zip(["plan", "inventory", "adjudication"], pins)))
        case = copy.deepcopy(DEMO)
        case[1][4].reverse()
        self.reject(case, "plan-mismatch", pins)
        case = copy.deepcopy(DEMO)
        case[2].pop(0)
        self.reject(case, "inventory-mismatch", pins)
        case = copy.deepcopy(DEMO)
        for review in case[3][:2]:
            review[4] = "reject"
        self.reject(case, "adjudication-mismatch", pins)
        self.assertEqual(invoke(b" " * 1048577, "pins")["error"], "request-limit")
        self.assertEqual(invoke(b'["unsafe",{}]', "pins")["error"], "invalid-wire")


if __name__ == "__main__":
    unittest.main(verbosity=2)
