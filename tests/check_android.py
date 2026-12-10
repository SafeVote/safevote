"""Check that the APK contains only the offline Format 2 ballot and no native bridge."""
from pathlib import Path
from subprocess import check_output
import sys
import zipfile


def check(apk, aapt):
    ballot = Path(__file__).resolve().parents[1] / "build/wasm/draft.html"
    badging = check_output([aapt, "dump", "badging", apk], text=True)
    for field in ("package: name='org.safevote.practice'", "targetSdkVersion:'35'",
                  "launchable-activity: name='org.safevote.desk.VotingDesk'"):
        if field not in badging:
            raise SystemExit(f"Missing Android application field: {field}")
    if "android.permission.INTERNET" in badging:
        raise SystemExit("The offline desk requested network access")

    with zipfile.ZipFile(apk) as package:
        dex = [package.read(path) for path in package.namelist()
               if path.startswith("classes") and path.endswith(".dex")]
        if not any(b"Lorg/safevote/desk/VotingDesk;" in data for data in dex):
            raise SystemExit("Missing the practice activity")
        for symbol in (b"Lorg/safevote/desk/VotingDesk$Bridge;", b"Lorg/safevote/SafeVote;",
                       b"addJavascriptInterface", b"SafeVoteAndroid", b"safeVoteReply"):
            if any(symbol in data for data in dex):
                raise SystemExit("The practice activity contains a native bridge")
        if any(path.startswith("lib/") for path in package.namelist()):
            raise SystemExit("Unexpected native library in the practice APK")
        assets = [path for path in package.namelist() if path.startswith("assets/")]
        if assets != ["assets/index.html"]:
            raise SystemExit("Expected exactly one offline HTML asset")
        if package.read("assets/index.html") != ballot.read_bytes():
            raise SystemExit("Packaged page differs from the Format 2 practice ballot")
    print(f"Verified the offline Format 2 practice ballot in {apk}")


if __name__ == "__main__":
    check(*sys.argv[1:])
