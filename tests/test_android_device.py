"""Synthetic Android activity snapshots. Never contact a device or start ADB."""
from contextlib import redirect_stdout
import io
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_android_device as desk

SERIAL = "emulator-5554"
APK = "/data/app/~~Test_User-1==/org.safevote.practice-probe_2==/base.apk"
DIGEST = "f" * 64
VISIBLE = """TASK org.safevote.practice id=80 userId=0
  ACTIVITY org.safevote.practice/org.safevote.desk.VotingDesk cafefe pid=3200 userId=0
    Local Activity 32cc State:
      mResumed=true mStopped=false mFinished=false
    View Hierarchy:
      android.widget.FrameLayout{abc V.E...... ........ 0,0-480,700}
        android.webkit.WebView{8293 VFEDHVC.. .F...... 0,32-480,664}
    android-extra-not-for-display
"""
STOPPED = VISIBLE.replace("mResumed=true mStopped=false", "mResumed=false mStopped=true")


def replies():
    return ["device", "35", "package:" + APK, DIGEST + "  " + APK,
            VISIBLE, VISIBLE, STOPPED, VISIBLE,
            "package:" + APK, DIGEST + "  " + APK]


MEMORY = """Applications Memory Usage (in Kilobytes):
** MEMINFO in pid 3200 [org.safevote.practice] **
                   Pss  Private  Private  SwapPss      Rss
                 Total    Dirty    Clean    Dirty    Total
                 ------   ------   ------   ------   ------
           TOTAL  12345     6789      120        0    22222
 App Summary
      TOTAL PSS:  12345     TOTAL RSS: 22222     TOTAL SWAP PSS: 0
private diagnostic
"""


def sampled():
    data = replies()
    for offset in range(4):
        data.insert(5 + 2 * offset, MEMORY.replace("12345", str(40000 + offset)))
    return data


class AndroidDeviceTests(unittest.TestCase):
    def exercise(self, data, answer="pass", memory=False):
        devices = [subprocess.CompletedProcess([], 0, (line + "\r\n").encode()) for line in data]
        self.output = io.StringIO()
        with redirect_stdout(self.output), patch.object(subprocess, "run", side_effect=devices) as calls:
            self.calls = calls
            desk.smoke(desk.reader(SERIAL), DIGEST, lambda prompt: answer, memory)

    def test_only_selected_device_and_read_only_queries(self):
        for level in ("33", "35"):
            data = replies()
            data[1] = level
            self.exercise(data)
            self.assertIn(f"Android API {level}", self.output.getvalue())
            for value in (SERIAL, APK, DIGEST, "android-extra-not-for-display"):
                self.assertNotIn(value, self.output.getvalue())
            package = [["shell", "pm", "path", "org.safevote.practice"], ["shell", "sha256sum", APK]]
            state = ["shell", "dumpsys", "activity", "org.safevote.practice/org.safevote.desk.VotingDesk"]
            expected = [["get-state"], ["shell", "getprop", "ro.build.version.sdk"],
                        *package, *([state] * 4), *package]
            self.assertEqual([call.args[0] for call in self.calls.call_args_list],
                             [["adb", "-s", SERIAL, *cmd] for cmd in expected])
            for call in self.calls.call_args_list:
                self.assertTrue(call.kwargs["check"] and call.kwargs["capture_output"])
                self.assertFalse(call.kwargs.get("shell"))
                self.assertLessEqual(call.kwargs["timeout"], 15)

    def test_memory_only_for_same_app_and_confirmed_cycle(self):
        self.exercise(sampled(), memory=True)
        output = self.output.getvalue()
        self.assertIn("start 40000\nreview 40001\nbackground 40002\nreset 40003\n", output)
        for value in (SERIAL, "3200", "22222", "private diagnostic"):
            self.assertNotIn(value, output)
        for index in (5, 7, 9, 11):
            self.assertEqual(self.calls.call_args_list[index].args[0],
                             ["adb", "-s", SERIAL, "shell", "dumpsys", "meminfo", "--local", desk.PACKAGE])

    def test_no_partial_samples_on_failure(self):
        for index, bad in (
            (9, MEMORY.replace("3200", "3300")), (9, MEMORY.replace(desk.PACKAGE, "other")),
            (9, MEMORY + MEMORY), (9, MEMORY.replace("Pss  Private", "Rss  Private")),
            (9, MEMORY.replace("TOTAL  12345", "TOTAL  unknown")),
            (9, MEMORY + "  TOTAL  1200  1100\n"), (13, "0" * 64 + "  " + APK),
        ):
            data = sampled()
            data[index] = bad
            with self.subTest(index=index, bad=bad), self.assertRaises(desk.Stop):
                self.exercise(data, memory=True)
            self.assertNotIn("40000", self.output.getvalue())
            self.assertNotIn("private diagnostic", self.output.getvalue())

    def test_no_implicit_device_or_raw_errors(self):
        for value in ("", " ", "-d", "any device", "device\nother"):
            with self.subTest(value=value), self.assertRaises(desk.Stop):
                desk.reader(value)
        for error in (FileNotFoundError("private"), subprocess.TimeoutExpired("private", 3),
                      subprocess.CalledProcessError(1, "private", output=b"private")):
            with patch.object(subprocess, "run", side_effect=error), self.assertRaises(desk.Stop) as failure:
                desk.reader(SERIAL)("get-state")
            self.assertNotIn("private", str(failure.exception))

    def test_refuse_wrong_build_and_ambiguous_package(self):
        for index, bad in ((0, "offline"), (1, "27"), (1, "35 extra"), (2, "package:" + APK + ";id"),
                           (2, f"package:{APK}\npackage:/other.apk"), (2, "package:/other/base.apk"),
                           (3, "0" * 64 + "  " + APK), (9, "0" * 64 + "  " + APK)):
            data = replies()
            data[index] = bad
            with self.subTest(index=index, bad=bad), self.assertRaises(desk.Stop):
                self.exercise(data)
            self.assertEqual(self.calls.call_count, index + 1)

    def test_a_fresh_launch_or_unconfirmed_hide_cannot_pass(self):
        for index, bad in (
            (4, STOPPED), (4, VISIBLE + VISIBLE), (4, VISIBLE.replace("desk.VotingDesk", "Other")),
            (4, VISIBLE + f"  ACTIVITY {desk.COMPONENT} deadbeef pid=(not running) userId=0\n"),
            (5, VISIBLE.replace("8293 V", "8293 I")), (6, VISIBLE),
            (6, STOPPED.replace("mStopped=true", "mStopped=false")),
            (7, STOPPED), (7, "missing diagnostics"), (7, VISIBLE.replace("3200", "4000")),
            (7, VISIBLE.replace("32cc", "ffff")), (7, VISIBLE.replace("8293", "1234")),
        ):
            data = replies()
            data[index] = bad
            with self.subTest(index=index), self.assertRaises(desk.Stop):
                self.exercise(data)
            self.assertEqual(self.calls.call_count, index + 1)
            self.assertNotIn("android-extra-not-for-display", self.output.getvalue())

    def test_operator_must_confirm_each_step(self):
        for answer in ("", "fail", "yes"):
            with self.assertRaises(desk.Stop):
                self.exercise(replies(), answer)
            self.assertEqual(self.calls.call_count, 4)


if __name__ == "__main__":
    unittest.main()
