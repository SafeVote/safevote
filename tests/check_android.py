"""Inspect the offline practice APK or compare two unsigned builds byte for byte."""
import hashlib
from pathlib import Path
from subprocess import check_output
import sys
import zipfile
import zlib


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
        if any(b"Lorg/safevote/desk/PracticeCheck;" in data for data in dex):
            raise SystemExit("Device instrumentation belongs only in the separate test APK")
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


def digest(stream):
    sha = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        sha.update(block)
    return sha.hexdigest()


def has_signing_block(raw, directory):
    # The APK v2/v3 block ends at the central directory. Check both length
    # words so a file whose contents end in the magic is still comparable.
    if directory < 32:
        return False
    raw.seek(directory - 24)
    size = int.from_bytes(raw.read(8), "little")
    if raw.read(16) != b"APK Sig Block 42" or not 24 <= size <= directory - 8:
        return False
    raw.seek(directory - size - 8)
    return int.from_bytes(raw.read(8), "little") == size


def inventory(path):
    with path.open("rb") as raw, zipfile.ZipFile(raw) as package:
        if has_signing_block(raw, package.start_dir):
            raise ValueError("expected an unsigned APK, found an APK signing block")
        entries = {}
        for info in package.infolist():
            name = info.filename
            if name != info.orig_filename or name in entries:
                raise ValueError(f"ambiguous or duplicate APK entry {name!a}")
            upper = name.upper()
            if upper.startswith("META-INF/") and upper.endswith((".SF", ".RSA", ".DSA", ".EC")):
                raise ValueError(f"expected an unsigned APK, found {name!a}")
            with package.open(info) as data:
                # Stream every entry, including metadata, and check the ZIP CRC.
                entries[name] = (digest(data), info)
        for name in ("AndroidManifest.xml", "classes.dex", "assets/index.html"):
            if name not in entries or not entries[name][1].file_size:
                raise ValueError(f"missing or empty practice APK entry {name!a}")
        # Only the whole-file digest decides equality. ZIP fields below
        # explain mismatches without normalizing away any bytes.
        raw.seek(0)
        return digest(raw), entries


def compare_unsigned(left, right):
    if left.samefile(right):
        raise ValueError("supply two separate APK files")
    first, a = inventory(left)
    second, b = inventory(right)
    if first == second:
        print(f"Identical unsigned APKs ({len(a)} entries), SHA-256 {first}")
        return

    differences = [f"Unsigned APKs differ. SHA-256 left {first}, right {second}"]
    for name in sorted(a.keys() | b.keys()):
        if name not in a:
            differences.append(f"Only in right: {name!a}")
        elif name not in b:
            differences.append(f"Only in left: {name!a}")
        else:
            x, old = a[name]
            y, new = b[name]
            if x != y:
                differences.append(f"Changed {name!a}: {old.file_size} bytes {x} -> {new.file_size} bytes {y}")
            else:
                fields = ("date_time", "compress_type", "compress_size", "extra", "comment",
                          "flag_bits", "external_attr", "internal_attr", "create_system")
                changed = [key for key in fields if getattr(old, key) != getattr(new, key)]
                if changed:
                    differences.append(f"ZIP metadata {name!a}: {', '.join(changed)}")
    if list(a) != list(b) and a.keys() == b.keys():
        differences.append("ZIP entry order differs")
    if len(differences) == 1:
        differences.append("Entry contents match but ZIP bytes differ (headers, layout or compressed data)")
    raise ValueError("\n".join(differences))


if __name__ == "__main__":
    if sys.argv[1:2] in (["--unsigned"], ["--compare-unsigned"]):
        if len(sys.argv) != 4:
            sys.exit("Usage: check_android.py --unsigned APK AAPT2 | --compare-unsigned LEFT.apk RIGHT.apk")
        try:
            if sys.argv[1] == "--unsigned":
                inventory(Path(sys.argv[2]))
                check(sys.argv[2], sys.argv[3])
            else:
                compare_unsigned(Path(sys.argv[2]), Path(sys.argv[3]))
        except (OSError, EOFError, ValueError, RuntimeError, zipfile.BadZipFile, zlib.error) as error:
            sys.exit(str(error))
    else:
        check(*sys.argv[1:])
