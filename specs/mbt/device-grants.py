"""Replay the deviceGrants restore cases against both committed SQLite files.

Node exercises the real ports in fresh processes. Python observes the files
read-only and restores exact pre-spend copies. A returned consume counts as
permission to call the key. No key or ballot is involved.
"""

from contextlib import closing
import hashlib
import json
from pathlib import Path
import shutil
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


if __name__ == "__main__":
    unittest.main()
