"""Replay the deviceGrants restore cases against the committed SQLite files.

Node exercises the real ports in fresh processes. Python observes the files
read-only and restores exact pre-spend copies. A caller needs a reply from
the last spend before dispatch. No key or ballot is involved.
"""

from contextlib import ExitStack, closing
import hashlib
import json
from pathlib import Path
import shutil
import select
import signal
import sqlite3
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
PORT = Path(__file__).with_suffix(".ts")
CRASH = ROOT / "tests/test_device_vault.ts"


def node(script, *args, check=True):
    return subprocess.run(["node", script, *args], cwd=ROOT, check=check,
                          stdout=subprocess.PIPE, timeout=35)


def value(path, column):
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        [(data,)] = db.execute(f"SELECT {column} FROM vault")
        return data


def boundaries(states):
    # The two reads in readDevice and the initial check and commits in
    # consumeDevice have no separate API replies. Compare at open/refusal,
    # key dispatch, restart and restore. A killed consume has no dispatch.
    for state in states:
        jobs = dict(state["jobs"]["#map"])
        if any(job not in ("", "open") for job in jobs.values()):
            continue
        yield (state["device"], state["unlock"],
               state["restoredDevice"], state["restoredUnlock"], state["stranded"],
               int(state["unlocks"]["#bigint"]), int(state["grants"]["#bigint"]),
               int(state["calls"]["#bigint"]), jobs["A"], jobs["B"])


class Replay(unittest.TestCase):
    def replay(self, scenario, steps):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name).resolve()
        states = json.loads(node(PORT, "trace", root, scenario).stdout)
        holder, key = root / "holder", root / "unlock"
        for folder in (holder, key):
            folder.mkdir(mode=0o700)
        device = holder / "device.sqlite"
        unlock = key / "unlock-grant.sqlite"
        node(PORT, "retain", holder, key)
        envelope = value(device, "envelope")
        digest = hashlib.sha256(envelope).digest()
        for path in (device, unlock):
            shutil.copyfile(path, root / path.name)

        restored = set()
        unlocks = grants = 0
        opener = ""
        observed = []
        for step in ("init", *steps):
            if step in ("A", "B"):
                node(PORT, "open", holder, key)
                opener = step
            elif step == "consume":
                self.assertTrue(opener)
                node(PORT, "consume", holder, key)
                opener = ""
                unlocks += 1
                grants += 1
            elif step == "kill":
                self.assertTrue(opener)
                child = node(CRASH, "after", holder, key, check=False)
                self.assertEqual(child.returncode, -signal.SIGKILL)
                self.assertEqual(child.stdout, b"after")
                unlocks += 1
                opener = ""
            elif step in ("device", "unlock"):
                path = device if step == "device" else unlock
                shutil.copyfile(root / path.name, path)
                restored.add(step)
            elif step == "refused":
                node(PORT, "refused", holder, key)
            else:
                self.assertIn(step, ("init", "restart"))
                self.assertFalse(opener)
            raw, marker = value(device, "envelope"), value(unlock, "digest")
            self.assertIn(raw, (None, envelope))
            self.assertIn(marker, (None, digest))
            stranded = marker is None and grants == 0
            observed.append((raw is None, marker is None, "device" in restored,
                             "unlock" in restored, stranded, unlocks, grants, grants,
                             "open" if opener == "A" else "", "open" if opener == "B" else ""))
        self.assertEqual(observed, list(boundaries(states)))
        return grants

    def test_single_restore(self):
        for folder in ("device", "unlock"):
            with self.subTest(folder=folder):
                steps = ("A", "consume", "restart", folder, "refused")
                self.assertEqual(self.replay(folder + "RestoreTest", steps), 1)

    def test_staggered_restore(self):
        steps = ("A", "consume", "restart", "device", "refused", "unlock", "B", "consume")
        self.assertEqual(self.replay("successiveTest", steps), 2)

    def test_interrupted(self):
        self.assertEqual(self.replay("gapTest", ("A", "kill", "refused")), 0)
        steps = ("A", "kill", "unlock", "B", "consume")
        self.assertEqual(self.replay("gapRestoreTest", steps), 1)

    def checkpoint(self, scenario, actions):
        # Both callers spend their local grants first. They keep their own
        # in-memory copies of the original identifier across restores.
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name).resolve()
        states = json.loads(node(PORT, "trace", root, scenario).stdout)
        expected = []
        for state in states:
            jobs = dict(state["jobs"]["#map"])
            if any(job in ("read", "checked", "first") for job in jobs.values()):
                continue
            expected.append((state["device"], state["unlock"], state["owner"],
                             int(state["spends"]["#bigint"]), int(state["calls"]["#bigint"]),
                             state["abandoned"], jobs["A"], jobs["B"]))

        holder, key, third = root / "holder", root / "unlock", root / "checkpoint"
        for folder in (holder, key, third):
            folder.mkdir(mode=0o700)
        node(PORT, "retain", holder, key, third)
        device, unlock = holder / "device.sqlite", key / "unlock-grant.sqlite"
        grant = third / "signing-checkpoint.sqlite"
        envelope, identifier = value(device, "envelope"), value(grant, "identifier")
        self.assertEqual(len(identifier), 32)
        digest = hashlib.sha256(envelope).digest()
        files = {"device": device, "unlock": unlock, "checkpoint": grant}
        for path in files.values():
            shutil.copyfile(path, root / path.name)

        def reply(proc):
            self.assertTrue(select.select([proc.stdout], [], [], 30)[0], "opener timeout")
            line = proc.stdout.readline()
            self.assertTrue(line, "opener exited without replying")
            return line.rstrip("\n")

        owner, spends, calls, abandoned = "", 0, 0, False
        children, jobs, observed = {}, {"A": "", "B": ""}, []
        initial = ("init", "A.open", "A.consume", "device", "unlock", "B.open", "B.consume")
        with ExitStack() as stack:
            for step in (*initial, *actions):
                if step in files:
                    path = files[step]
                    shutil.copyfile(root / path.name, path)
                    if step == "checkpoint":
                        owner = ""
                elif step != "init":
                    who, command = step.split(".")
                    if command == "open":
                        proc = stack.enter_context(subprocess.Popen(
                            ["node", PORT, "opener", holder, key, third], cwd=ROOT,
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True))
                        stack.callback(proc.kill)
                        children[who] = proc
                        jobs[who] = reply(proc)
                    else:
                        proc = children[who]
                        if command == "stop":
                            proc.kill()
                        else:
                            proc.stdin.write(command + "\n")
                            proc.stdin.flush()
                        if command in ("lose", "stop"):
                            self.assertEqual(proc.wait(timeout=30), -signal.SIGKILL)
                            self.assertEqual(proc.stdout.read(), "", "unexpected grant reply")
                            abandoned = command == "lose" or jobs[who] == "permitted"
                            jobs[who] = ""
                        else:
                            result = reply(proc)
                            if result == "dispatch":
                                calls += 1
                            jobs[who] = "" if result in ("refused", "dispatch") else result
                    if not owner and value(grant, "identifier") is None:
                        owner = who
                        spends += 1

                raw, marker = value(device, "envelope"), value(unlock, "digest")
                self.assertIn(raw, (None, envelope))
                self.assertIn(marker, (None, digest))
                self.assertEqual(value(grant, "identifier"), None if owner else identifier)
                observed.append((raw is None, marker is None, owner, spends, calls, abandoned,
                                 jobs["A"], jobs["B"]))
        self.assertEqual(observed, expected)
        return calls

    def test_checkpoint(self):
        cases = [
            ("Race", ("B.claim", "A.claim", "B.dispatch"), 1),
            ("Lost", ("A.lose", "B.claim"), 0),
            ("Crash", ("A.claim", "A.stop", "B.claim"), 0),
            ("Before", ("A.stop", "B.claim", "B.dispatch"), 1),
            ("Rollback", ("A.claim", "checkpoint", "B.claim", "B.dispatch", "A.dispatch"), 2),
        ]
        for case, steps, calls in cases:
            with self.subTest(case=case):
                self.assertEqual(self.checkpoint("checkpoint" + case + "Test", steps), calls)


if __name__ == "__main__":
    unittest.main()
