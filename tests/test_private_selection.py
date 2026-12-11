"""Finite synthetic selection comparison only. No ciphertext or privacy claim.

After lake build SafeVote:static Hash:static, run python3 tests/test_private_selection.py.
"""
import copy
import itertools
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

from test_reconcile import LAKE, ROOT, checked, commitments, encode

# Two eligible people, two used channels. The plan grammar still requires
# all five channels exactly once. No other channel has a grant.
PEOPLE = ("alpha", "beta")
REVIEWERS = ["east", "west"]
ELECTION = "trial-1"


def scenario(remote_first, remote_masks, verdicts):
    channels = ["remote", "provisional"] if remote_first else ["provisional", "remote"]
    plan = [ELECTION, "trial-policy", "100", "200", channels + ["mail", "backup", "in-person"],
            REVIEWERS, [], []]
    rows, reviews = [], []
    for person, mask, verdict in zip(PEOPLE, remote_masks, verdicts):
        plan[6].append([person, "ward", "style", "eligible"])
        # Arrival at 140 belongs to the second grant, even at serial 1.
        for label, channel, start, end, serial, received, present in (
                ("old", "remote", "100", "140", "4294967295", "139", mask & 1),
                ("new", "remote", "140", "200", "1", "140", mask & 2),
                ("hold", "provisional", "100", "200", "7", "120", verdict is not None)):
            name = person + "-" + label
            token = "grant-" + name
            plan[7].append([token, person, channel, start, end])
            if present:
                rows.append([ELECTION, name, person, "ward", "style", channel, token,
                             start, serial, received])
        if verdict is not None:
            reviews.extend([ELECTION, person + "-hold", person, reviewer, verdict, "reviewed"]
                           for reviewer in REVIEWERS)
    return ["sv-reconcile-1", plan, rows, reviews]


def oracle(remote_first, masks, verdicts):
    # A truth table on the generator's independent input choices. Do not
    # read grant timestamps, serials, priorities or computed scores from Lean.
    outcomes = {}
    for person, mask, verdict in zip(PEOPLE, masks, verdicts):
        remote = (None, "old", "new", "new")[mask]
        hold = "hold" if verdict == "accept" else None
        winner = (remote or hold) if remote_first else (hold or remote)
        selected = person + "-" + winner if winner else None
        for label, present in (("old", mask & 1), ("new", mask & 2), ("hold", verdict is not None)):
            if not present:
                continue
            if label == "hold" and verdict == "reject":
                status = "provisional-rejected"
            elif label == winner:
                status = "effective"
            elif label == "hold" or winner == "hold":
                status = "channel-precedence"
            else:
                status = "superseded"
            name = person + "-" + label
            outcomes[name] = [name, status, selected]
    return outcomes


def permutations():
    for first, masks, verdicts in itertools.product(
            (False, True), itertools.product(range(4), repeat=2),
            itertools.product((None, "accept", "reject"), repeat=2)):
        version, plan, rows, reviews = scenario(first, masks, verdicts)
        outcomes = oracle(first, masks, verdicts)
        # Exhaust each order independently, sharing the identity permutation.
        orders = itertools.chain(
            ((rs, reviews) for rs in itertools.permutations(rows)),
            ((rows, rs) for rs in itertools.islice(itertools.permutations(reviews), 1, None)))
        for inventory, adjudication in orders:
            decisions = [outcomes[row[1]] for row in inventory]
            effective = [name for name, status, _ in decisions if status == "effective"]
            yield [version, plan, inventory, adjudication], {
                "version": 1, "ok": True, "result": {
                    "check": "private-reconciliation", "election": ELECTION,
                    "policy": plan[1], "effective": effective, "decisions": decisions}}


# ReconcileMain accepts one case per process. Compile a temporary test driver
# that calls the very same checker and renderer for each compact line. Each
# check still has its own independent plan, inventory and adjudication pins.
DRIVER = r"""
import SafeVote.Reconcile.Codec

def main : IO Unit := do
  let input ← IO.getStdin
  repeat
    let line ← input.getLine
    if line.isEmpty then break
    let [p, i, d, body] := line.splitOn " " | throw (IO.userError "bad test row")
    let result := SafeVote.Reconcile.Codec.evaluate ["check", p, i, d] body.trimAsciiEnd.toString.toUTF8
    IO.println (SafeVote.Reconcile.Codec.render result)
"""


def replay_all():
    with tempfile.TemporaryDirectory() as tmp:
        driver = Path(tmp) / "Selection.lean"
        driver.write_text(DRIVER)
        source = driver.with_suffix(".c")
        program = driver.with_suffix("")
        subprocess.run([LAKE, "env", "lean", f"--root={tmp}", "-c", source, driver], cwd=ROOT, check=True)
        subprocess.run([LAKE, "env", "leanc", "-O2", "-o", program, source,
                        ".lake/build/lib/libsafevote_SafeVote.a", ".lake/build/lib/libsafevote_Hash.a"],
                       cwd=ROOT, check=True)
        data = b"".join(" ".join(commitments(case)).encode() + b" " + encode(case) + b"\n"
                        for case, _ in permutations())
        return subprocess.check_output([program], input=data, timeout=120).splitlines()


class PrivateSelection(unittest.TestCase):
    def test_all_small_inventories(self):
        replies = replay_all()
        self.assertEqual(len(replies), 16250)
        count = 0
        for case, want in permutations():
            self.assertEqual(json.loads(replies[count]), want, f"case {count}: {case}")
            count += 1
        self.assertEqual(count, len(replies))

    def test_frozen_inventory_and_grant_boundaries(self):
        case = scenario(False, (3, 3), ("reject", "accept"))
        pins = commitments(case)
        # This test drives the ordinary single-request entry point as well.
        self.assertEqual(checked(case, pins)["result"]["effective"], ["alpha-new", "beta-hold"])

        def reject(why, edit, frozen=True):
            other = copy.deepcopy(case)
            edit(other)
            self.assertEqual(checked(other, pins if frozen else None),
                             {"version": 1, "ok": False, "error": why})

        def switched_election(x):
            x[1][0] = "trial-2"
            for record in x[2] + x[3]:
                record[0] = "trial-2"

        def changed_review(x):
            for review in x[3][:2]:
                review[4] = "accept"

        def swap_grants(x):
            alpha, beta = x[2][0], x[2][3]
            alpha[6], beta[6] = beta[6], alpha[6]

        def received(row, time):
            def change(x):
                x[2][row][9] = time
            return change

        reject("inventory-mismatch", lambda x: x[2].pop(0))  # even a losing row
        reject("inventory-mismatch", lambda x: x[2].append(x[2][0]))
        reject("inventory-mismatch", swap_grants)
        reject("plan-mismatch", lambda x: x[1][4].reverse())
        reject("plan-mismatch", switched_election)  # identical winners, different election
        reject("adjudication-mismatch", changed_review)
        reject("duplicate-return", lambda x: x[2].append(x[2][0]), frozen=False)
        for edit in (received(0, "140"), received(1, "139"), swap_grants):
            reject("wrong-or-inactive-credential", edit, frozen=False)


if __name__ == "__main__":
    unittest.main(verbosity=2)
