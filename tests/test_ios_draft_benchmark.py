"""Exercise the simulator driver's real pipes without Node, Xcode or a device."""

import json
from pathlib import Path
import runpy
import sys
import tempfile
import unittest
from unittest.mock import patch


HERE = Path(__file__).resolve()
PACKET = b"synthetic\0" * 8192


def stand_in(log, name):
    # The two children must each receive the same full packet before any
    # commands. Record actual execution order independently of the report.
    source = sys.stdin.buffer
    if source.read(len(PACKET)) != PACKET:
        raise SystemExit(1)
    for step in range(1, 5):
        if source.read(1) != bytes([step]):
            raise SystemExit(1)
        with open(log, "a", encoding="ascii") as events:
            events.write(name[0])
        print(json.dumps({"present": step, "select": 0 if name == "invalid" else 2,
                          "finish": 3}), flush=True)
    if source.read(1) != b"\x05":
        raise SystemExit(1)
    if name == "mixed64":
        print("SafeVote scalar calls: power=15 powerProduct=75", file=sys.stderr)
    if name == "fallback":
        print("SafeVote scalar calls: power=15 powerProduct=74", file=sys.stderr)
    if name == "extra":
        print("unexpected")
    if name == "failed":
        raise SystemExit(1)


class SimulatorDriverTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with patch.object(sys, "path", sys.path.copy()):
            script = runpy.run_path(str(HERE.parents[1] / "scripts/benchmark-ios-draft.py"))
        cls.replay = staticmethod(script["replay"])

    def exercise(self, portable="portable", mixed=None):
        programs = {"portable": portable}
        if mixed:
            programs["mixed64"] = mixed
        with tempfile.TemporaryDirectory() as tmp, patch(
            "subprocess.check_output", return_value=PACKET
        ) as fixture:
            log = Path(tmp) / "order"
            result = self.replay(programs, [sys.executable, "-IB", HERE, "--child", log])
            fixture.assert_called_once()
            return result, log.read_text(encoding="ascii")

    def test_ordered_trials(self):
        single, order = self.exercise()
        self.assertEqual(order, "pppp")
        expected = [{"present": i, "select": 2, "finish": 3} for i in range(1, 5)]
        self.assertEqual(single["trialsNs"], expected)
        paired, order = self.exercise(mixed="mixed64")
        self.assertEqual(order, "pmmppmmp")
        self.assertEqual(paired["mixed64CallsIncludingControls"], {"power": 15, "powerProduct": 75})
        self.assertEqual(len(paired["pairs"]), 4)
        for i, pair in enumerate(paired["pairs"]):
            names = ["portable", "mixed64"]
            if i % 2:
                names.reverse()
            self.assertEqual(pair, [{"backend": name, "ns": expected[i]} for name in names])

    def test_reject_bad_run(self):
        # Four valid rows are insufficient if the control phase or routing failed.
        for name in ("fallback", "portable"):
            with self.subTest(mixed=name), self.assertRaisesRegex(SystemExit, "mixed64"):
                self.exercise(mixed=name)
        for name in ("failed", "extra", "mixed64"):
            with self.subTest(portable=name), self.assertRaisesRegex(SystemExit, "portable"):
                self.exercise(portable=name)
        with self.assertRaisesRegex(SystemExit, "Invalid simulator timing"):
            self.exercise(portable="invalid")


if __name__ == "__main__":
    if sys.argv[1:2] == ["--child"]:
        stand_in(*sys.argv[2:])
    else:
        unittest.main()
