"""Inspect a built practice APK against the desk generated in this checkout."""
from pathlib import Path
from subprocess import check_output
import sys
import zipfile


def check(apk, aapt):
    desk = Path(__file__).resolve().parents[1] / "build/web/ui/web"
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
        for name in ("org/safevote/desk/VotingDesk", "org/safevote/desk/VotingDesk$Bridge",
                     "org/safevote/SafeVote"):
            if not any(f"L{name};".encode() in data for data in dex):
                raise SystemExit(f"Missing Android class descriptor: {name}")
        expected = {"assets/" + path.relative_to(desk).as_posix(): path
                    for path in desk.rglob("*") if path.is_file()}
        actual = sorted(path for path in package.namelist() if path.startswith("assets/"))
        if "assets/index.html" not in expected or actual != sorted(expected):
            raise SystemExit("The APK assets differ from the built desk file list")
        for name, path in expected.items():
            if package.read(name) != path.read_bytes():
                raise SystemExit(f"Changed Android asset: {name}")
    print(f"Verified the offline practice desk, Kotlin bridge and {len(expected)} assets in {apk}")


if __name__ == "__main__":
    check(*sys.argv[1:])
