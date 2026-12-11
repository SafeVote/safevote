"""Run the real practice ballot in a disposable iOS Simulator app."""
import argparse
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import tempfile
import time
from uuid import UUID

ROOT = Path(__file__).resolve().parents[1]
BUNDLE = "org.safevote.practice.check"
SIMCTL = [os.environ["SIMCTL"]] if "SIMCTL" in os.environ else ["xcrun", "simctl"]


def run(*args, timeout=120):
    return subprocess.check_output(args, cwd=ROOT, text=True, timeout=timeout).strip()


def build(work):
    app = work / "PracticeCheck.app"
    (app / "web").mkdir(parents=True)
    shutil.copyfile(ROOT / "build/wasm/draft.html", app / "web/index.html")
    frameworks = app / "Frameworks"
    frameworks.mkdir()
    library = frameworks / "libSafeVoteDesk.dylib"
    sdk = run("xcrun", "--sdk", "iphonesimulator", "--show-sdk-path")
    swift = ["xcrun", "--sdk", "iphonesimulator", "swiftc", "-parse-as-library",
             "-sdk", sdk, "-target", "arm64-apple-ios16.0-simulator"]
    run(*swift, "-enable-testing", "-module-name", "SafeVoteDesk", "-emit-module",
        "-emit-module-path", work / "SafeVoteDesk.swiftmodule", "-emit-library",
        "ui/swift/VotingDesk.swift", "-o", library, "-Xlinker", "-install_name",
        "-Xlinker", "@executable_path/Frameworks/libSafeVoteDesk.dylib")
    run(*swift, "-I", work, "-L", frameworks, "-lSafeVoteDesk", "tests/PracticeWalkthrough.swift",
        "tests/IOSDeskTest.swift",
        "-o", app / "PracticeCheck")
    (app / "Info.plist").write_bytes(plistlib.dumps({
        "CFBundleIdentifier": BUNDLE, "CFBundleExecutable": "PracticeCheck",
        "CFBundleVersion": "1", "CFBundlePackageType": "APPL", "CFBundleName": "PracticeCheck",
        "CFBundleSupportedPlatforms": ["iPhoneSimulator"], "UIDeviceFamily": [1],
        "MinimumOSVersion": "16.0", "UILaunchScreen": {},
        "UIApplicationSceneManifest": {"UIApplicationSupportsMultipleScenes": False},
    }))
    run("codesign", "--force", "--sign", "-", library)
    run("codesign", "--force", "--sign", "-", app)
    return app


def exercise(device, app):
    run(*SIMCTL, "install", device, app)
    data = Path(run(*SIMCTL, "get_app_container", device, BUNDLE, "data"))
    marker = data / "Documents/progress"

    def wait(target):
        end = time.monotonic() + 240
        prior = None
        while time.monotonic() < end:
            if marker.is_file():
                current = marker.read_text()
                if current == target:
                    return
                if current not in ("opening", "cancel", "review", "hide", "hidden", "reset"):
                    raise SystemExit(f"Practice check failed after {prior or 'launch'}.")
                prior = current
            time.sleep(0.1)
        raise SystemExit(f"Timed out after {prior or 'launch'}.")

    launch = [*SIMCTL, "launch", device, BUNDLE]
    original = run(*launch)
    if not original.startswith(BUNDLE + ": ") or not original.split(": ")[-1].isdecimal():
        raise SystemExit("Missing simulator launch identity.")
    wait("hide")
    run(*SIMCTL, "launch", device, "com.apple.Preferences")
    wait("hidden")
    if run(*launch) != original:
        raise SystemExit("Practice app restarted instead of resuming.")
    wait("passed")
    print("Cancelled preparation, cleared review on background, then edited yes to skip, finished and reopened a blank ballot.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--device-type", required=True, help="Installed iPhone simulator device type ID")
    parser.add_argument("--runtime", required=True, help="Installed iOS simulator runtime ID")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        app = build(Path(tmp))
        created = run(*SIMCTL, "create", "SafeVote Practice Check", args.device_type, args.runtime)
        device = str(UUID(created)).upper()
        try:
            run(*SIMCTL, "bootstatus", device, "-b", timeout=300)
            exercise(device, app)
        finally:
            try:
                run(*SIMCTL, "shutdown", device)
            finally:
                run(*SIMCTL, "delete", device)


if __name__ == "__main__":
    main()
