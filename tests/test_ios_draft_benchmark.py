"""Exercise the simulator driver's real pipes without Node, Xcode or a device."""

import json
import sys


PACKET = b"synthetic\0" * 8192
GROUP_POWERS = 1517


def stand_in(log, name):
    # Each child gets the full packet once. Distinct timings identify which
    # child supplied each sample independently of the driver's backend label.
    source = sys.stdin.buffer
    if source.read(len(PACKET)) != PACKET:
        raise SystemExit(1)
    if name.startswith("swift"):
        if name != "swift-missing":
            print("Swift cleanup checked")
        products = 59 if name == "swift-short" else 60
        print(f"SafeVote scalar calls: power=12 powerProduct={products}", file=sys.stderr)
        raise SystemExit(87 if name == "swift-failed" else 0)
    select = {"portable": 1, "mixed64": 2, "full64": 3, "invalid": 0}.get(name, 1)
    for step in range(1, 5):
        if source.read(1) != bytes([step]):
            raise SystemExit(1)
        with open(log, "a", encoding="ascii") as events:
            events.write(name[0])
        print(json.dumps({"present": step, "select": select, "finish": 3}), flush=True)
    if source.read(1) != b"\x05":
        raise SystemExit(1)
    if name in ("cleanup64", "short-buffer", "short-stack"):
        checked = 251039 if name == "short-buffer" else 251040
        clears = 314 if name == "short-stack" else 315
        print(f"Checked {checked} cleared bytes and {clears} stack clears", file=sys.stderr)
        name = "mixed64"
    if name in ("mixed64", "full64", "bad-group"):
        print("SafeVote scalar calls: power=15 powerProduct=75", file=sys.stderr)
    if name in ("fallback", "bad-scalar"):
        print("SafeVote scalar calls: power=15 powerProduct=74", file=sys.stderr)
    if name in ("full64", "bad-group", "bad-scalar"):
        groups = GROUP_POWERS - 1 if name == "bad-group" else GROUP_POWERS
        print(f"HACL* group powers: {groups}", file=sys.stderr)
    if name == "extra":
        print("unexpected")
    if name == "failed":
        raise SystemExit(1)


# Keep the test harness and its imports out of the short-lived stand-ins.
if __name__ == "__main__" and sys.argv[1:2] == ["--child"]:
    stand_in(*sys.argv[2:])
    sys.exit(0)


from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch


HERE = Path(__file__).resolve()


class SimulatorDriverTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with patch.object(sys, "path", sys.path.copy()):
            script = runpy.run_path(str(HERE.parents[1] / "scripts/benchmark-ios-draft.py"))
        cls.replay = staticmethod(script["replay"])

    def exercise(self, portable="portable", mixed=None, full=None, cleanup=None):
        programs = {"cleanup64": cleanup} if cleanup else {"portable": portable}
        if mixed:
            programs["mixed64"] = mixed
        if full:
            programs["full64"] = full
        with tempfile.TemporaryDirectory() as tmp, patch(
            "subprocess.check_output", return_value=PACKET
        ) as fixture:
            log = Path(tmp) / "order"
            result = self.replay(programs, [sys.executable, "-IBS", HERE, "--child", log])
            fixture.assert_called_once()
            return result, log.read_text(encoding="ascii")

    def test_ordered_trials(self):
        single, order = self.exercise()
        self.assertEqual(order, "pppp")
        self.assertEqual(single["trialsNs"], [
            {"present": step, "select": 1, "finish": 3} for step in range(1, 5)
        ])
        names = {"p": ("portable", 1), "m": ("mixed64", 2), "f": ("full64", 3)}
        for key, rounds, full in (("pairs", ["pm", "mp", "pm", "mp"], None),
                                  ("rounds", ["pmf", "mfp", "fpm", "pmf"], "full64")):
            with self.subTest(key=key):
                report, order = self.exercise(mixed="mixed64", full=full)
                self.assertEqual(order, "".join(rounds))
                self.assertEqual(len(report[key]), len(rounds))
                for step, row in enumerate(rounds, 1):
                    expected = []
                    for letter in row:
                        backend, select = names[letter]
                        ns = {"present": step, "select": select, "finish": 3}
                        expected.append({"backend": backend, "ns": ns})
                    self.assertEqual(report[key][step - 1], expected)
                scalars = {"power": 15, "powerProduct": 75}
                self.assertEqual(report["mixed64CallsIncludingControls"], scalars)
                if full:
                    self.assertEqual(report["full64CallsIncludingControls"],
                                     {**scalars, "groupPowers": GROUP_POWERS})

    def test_swift_cleanup(self):
        def replay(name):
            with patch("subprocess.check_output", return_value=PACKET):
                return self.replay({"swift64": name}, [sys.executable, "-IBS", HERE, "--child", "-"])

        self.assertEqual(replay("swift64"), {
            "swiftCleanup": True, "callsIncludingControls": {"power": 12, "powerProduct": 60}
        })
        for name in ("swift-missing", "swift-short", "swift-failed"):
            with self.subTest(name=name), self.assertRaisesRegex(SystemExit, "Swift cleanup"):
                replay(name)

    def test_cleanup_only(self):
        report, order = self.exercise(cleanup="cleanup64")
        self.assertEqual(order, "cccc")
        self.assertEqual(report, {"checkedAdapterBytes": 251040, "stackClears": 315,
                                  "callsIncludingControls": {"power": 15, "powerProduct": 75}})
        for name in ("mixed64", "short-buffer", "short-stack"):
            with self.subTest(child=name), self.assertRaisesRegex(SystemExit, "cleanup64"):
                self.exercise(cleanup=name)
        with self.assertRaisesRegex(SystemExit, "mixed64"):
            self.exercise(mixed="cleanup64")

    def test_reject_bad_run(self):
        # Four valid rows are insufficient if the control phase or routing failed.
        for name in ("fallback", "portable", "full64"):
            with self.subTest(mixed=name), self.assertRaisesRegex(SystemExit, "mixed64"):
                self.exercise(mixed=name)
        for name in ("mixed64", "bad-group", "bad-scalar"):
            with self.subTest(full=name), self.assertRaisesRegex(SystemExit, "full64"):
                self.exercise(mixed="mixed64", full=name)
        for name in ("failed", "extra", "mixed64"):
            with self.subTest(portable=name), self.assertRaisesRegex(SystemExit, "portable"):
                self.exercise(portable=name)
        with self.assertRaisesRegex(SystemExit, "Invalid simulator timing"):
            self.exercise(portable="invalid")


if __name__ == "__main__":
    unittest.main()
