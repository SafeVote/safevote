#!/usr/bin/env python3
"""Guide an operator through an already installed synthetic Android practice ballot."""
import argparse
import os
from pathlib import Path
import re
import subprocess
import sys
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_android

PACKAGE = "org.safevote.practice"
COMPONENT = PACKAGE + "/org.safevote.desk.VotingDesk"


class Stop(Exception):
    """Only fixed diagnostics go to the terminal, never device output."""


def reader(serial):
    if not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9._:-]{0,127}", serial):
        raise Stop("Supply one explicit test device serial.")

    def query(*command):
        try:
            result = subprocess.run(["adb", "-s", serial, *command], capture_output=True,
                                    check=True, timeout=15, stdin=subprocess.DEVNULL)
        except (OSError, subprocess.SubprocessError):
            raise Stop("ADB unavailable or test device did not answer.") from None
        return result.stdout.decode("utf-8", errors="replace").strip()

    return query


def installed(query, digest):
    path = query("shell", "pm", "path", PACKAGE)
    # ADB combines shell arguments on the device. Admit only a single ordinary
    # base APK path, never split packages, diagnostics or shell metacharacters.
    match = re.fullmatch(r"package:(/data/app/(?:~~[A-Za-z0-9_=+-]+/)?"
                         + re.escape(PACKAGE) + r"-[A-Za-z0-9_=+-]+/base\.apk)", path)
    if not match:
        raise Stop("Expected one installed SafeVote practice APK.")
    result = query("shell", "sha256sum", match[1])
    if not re.fullmatch(digest + r"[ \t]+" + re.escape(match[1]), result):
        raise Stop("The installed APK does not match the local debug build.")


def activity(query, foreground):
    # Restrict dumpsys to VotingDesk. AOSP reports the activity record, PID,
    # local Activity instance and the View hierarchy separately. Missing or
    # ambiguous diagnostics cannot establish a hide/restore cycle.
    data = query("shell", "dumpsys", "activity", COMPONENT)
    # Count stopped tasks too. Their "pid=(not running)" record would
    # disappear if we filtered for numeric PIDs before checking uniqueness.
    records = re.findall(r"(?m)^[ \t]*ACTIVITY\b.*$", data)
    if len(records) != 1:
        raise Stop("Expected one practice activity.")
    record = re.match(r"\s*ACTIVITY (\S+) ([0-9a-f]+) pid=([1-9][0-9]*)\b", records[0])
    local = re.findall(r"Local Activity ([0-9a-f]+) State:", data)
    states = re.findall(r"mResumed=(\w+) mStopped=(\w+) mFinished=(\w+)", data)
    expected = ("true", "false", "false") if foreground else ("false", "true", "false")
    if (not record or record[1] != COMPONENT or len(local) != 1
            or states != [expected]):
        raise Stop("Could not confirm the requested practice activity state.")
    views = re.findall(r"(?m)^\s*android\.webkit\.WebView\{([0-9a-f]+) ([VIG])", data)
    if len(views) != 1 or (foreground and views[0][1] != "V"):
        raise Stop("Could not confirm the practice WebView.")
    return record.groups(), local[0], views[0][0]


def app_pss(query, pid):
    # Ask the system for a snapshot without calling into the app. The
    # first column of the default meminfo TOTAL row is proportional set
    # size in KiB. Check the column heading and process before using it.
    data = query("shell", "dumpsys", "meminfo", "--local", PACKAGE)
    records = re.findall(r"(?m)^[ \t]*\*\* MEMINFO in pid .*$", data)
    if (len(records) != 1 or records[0].strip() != f"** MEMINFO in pid {pid} [{PACKAGE}] **"
            or not re.search(r"(?m)^[ \t]*Pss[ \t]+Private\b", data)):
        raise Stop("Could not identify the practice app memory report.")
    totals = re.findall(r"(?m)^[ \t]*TOTAL[ \t]+([1-9][0-9]{0,9})[ \t]+[0-9]+\b", data)
    if len(totals) != 1:
        raise Stop("Expected one practice app memory total.")
    return int(totals[0])


def smoke(query, digest, answer, memory=False):
    if query("get-state") != "device":
        raise Stop("The selected device is unavailable.")
    api = query("shell", "getprop", "ro.build.version.sdk")
    if not re.fullmatch(r"[1-9][0-9]{1,2}", api) or int(api) < 28:
        raise Stop("Expected Android API level 28 or later.")
    installed(query, digest)
    print(f"Android API {api}. Use only this practice app. Type pass at each successful step.")
    samples = []
    original = None
    for foreground, prompt in (
        (True, "Open SafeVote Desk full screen. Check that the status icons are legible "
               "and the start controls clear the system bars."),
        (True, "Start practice, choose yes and review. Check that the review shows yes "
               "and the controls are readable and reachable. Stay on the review."),
        (False, "Go Home. Wait for the transition to finish and leave the app in the background."),
        (True, "Return via Recents. Check that the start screen appears without the review. "
               "Start practice again. Check that nothing is selected and review is disabled."),
    ):
        if answer(prompt + "\n> ") != "pass":
            raise Stop("Operator did not confirm this step.")
        current = activity(query, foreground)
        if original is not None and current != original:
            raise Stop("The activity or WebView changed. A fresh launch cannot prove clearing.")
        original = current
        if memory:
            samples.append(app_pss(query, current[0][2]))
    installed(query, digest)
    print("Matched the APK. The same activity stopped and resumed with the same WebView. "
          "The operator confirmed the display, review and reset.")
    if memory:
        print("App process PSS snapshots (KiB), excluding separate WebView renderers.")
        for stage, value in zip(("start", "review", "background", "reset"), samples):
            print(f"{stage} {value}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serial", required=True, help="Explicit serial of an authorized test device")
    parser.add_argument("--memory", action="store_true",
                        help="Sample the practice app process PSS at each confirmed step")
    args = parser.parse_args()
    try:
        query = reader(args.serial)
        os.chdir(Path(__file__).resolve().parents[1])
        apks = list(Path("ui/kotlin/build/outputs/apk/debug").glob("*.apk"))
        if len(apks) != 1 or not os.environ.get("ANDROID_HOME"):
            raise Stop("Set ANDROID_HOME and build one debug APK with make android-apk first.")
        apk = apks[0]
        check_android.check(apk, Path(os.environ["ANDROID_HOME"]) / "build-tools/35.0.0/aapt2")
        with apk.open("rb") as stream:
            digest = check_android.digest(stream)
        smoke(query, digest, input, args.memory)
    except Stop as error:
        sys.exit(str(error))
    except (EOFError, KeyboardInterrupt):
        sys.exit("Device check cancelled.")
    except (OSError, subprocess.SubprocessError, zipfile.BadZipFile):
        sys.exit("Could not inspect the local debug build.")


if __name__ == "__main__":
    main()
