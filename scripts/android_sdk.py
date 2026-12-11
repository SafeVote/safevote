#!/usr/bin/env python3
"""Inventory or check the external Android SDK packages used by the APK targets."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kit_inventory
import kit_mirror

PLATFORM = "platforms/android-35"
TOOLS = "build-tools/35.0.0"
LOCAL = Path(__file__).resolve().parents[1] / "ui/kotlin/local.properties"


def _revision(directory: Path, package: str) -> str:
    with kit_inventory._regular(directory / "source.properties") as stream:
        data = stream.read(65537)
    if len(data) > 65536:
        raise ValueError("Oversized Android package properties")
    lines = data.decode("ascii").splitlines()

    def field(key):
        values = [line[len(key) + 1:] for line in lines if line.startswith(key + "=")]
        if len(values) != 1:
            raise ValueError(f"Missing or repeated {key} in {package}")
        return values[0]

    revision = field("Pkg.Revision")
    if package == PLATFORM:
        if field("AndroidVersion.ApiLevel") != "35" or not re.fullmatch("[1-9][0-9]*", revision):
            raise ValueError("Expected Android platform 35")
    elif revision != "35.0.0":
        raise ValueError("Expected Android build-tools 35.0.0")
    return revision


def inventory(home: Path) -> bytes:
    """Hash both installed packages in full, independent of installation path and mtime."""
    if not home.is_absolute():
        raise ValueError("Use an absolute ANDROID_HOME")
    system, arch = kit_inventory._host()
    home = kit_mirror._direct(home)
    packages, directories, files, executables = {}, [], {}, []
    for package in (PLATFORM, TOOLS):
        root = kit_mirror._direct(home / package)
        pending = [root]
        while pending:
            directory = pending.pop()
            directories.append(directory.relative_to(home).as_posix())
            for path in directory.iterdir():
                info = path.lstat()
                if stat.S_ISDIR(info.st_mode):
                    pending.append(path)
                    continue
                if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                    raise ValueError(f"Unexpected Android SDK entry: {path}")
                name = path.relative_to(home).as_posix()
                digest = hashlib.sha256()
                with kit_inventory._regular(path) as stream:
                    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                        digest.update(chunk)
                files[name] = digest.hexdigest()
                if info.st_mode & 0o111:
                    executables.append(name)
        packages[package] = _revision(root, package)

    for package, names in (
        (PLATFORM, ("android.jar", "core-for-system-modules.jar", "framework.aidl")),
        (TOOLS, ("aapt2", "apksigner", "lib/apksigner.jar", "core-lambda-stubs.jar")),
    ):
        for name in names:
            if f"{package}/{name}" not in files:
                raise ValueError(f"Missing Android SDK input: {package}/{name}")
    for tool in ("aapt2", "apksigner"):
        if not os.access(home / TOOLS / tool, os.X_OK):
            raise ValueError(f"Expected executable Android tool: {tool}")

    result = dict(version=1, platform=system, arch=arch, packages=packages,
                  directories=sorted(directories), files=files, executables=sorted(executables))
    return (json.dumps(result, sort_keys=True, separators=(",", ":")) + "\n").encode("ascii")


def verify(home: Path, expected: str) -> None:
    if not re.fullmatch("[0-9a-f]{64}", expected):
        raise ValueError("Expected a lowercase Android SDK inventory SHA-256")
    if hashlib.sha256(inventory(home)).hexdigest() != expected:
        raise ValueError("Android SDK inventory differs from the approved digest")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("inventory", help="Print the canonical JSON inventory to stdout")
    commands.add_parser("verify", help="Check a separately approved inventory digest").add_argument("digest")
    args = parser.parse_args()
    try:
        home = Path(os.environ.get("ANDROID_HOME", ""))
        # Both Gradle and the Makefile's inspection tools must use this SDK.
        if os.path.lexists(LOCAL):
            raise ValueError("Use a clean checkout without ui/kotlin/local.properties")
        other = os.environ.get("ANDROID_SDK_ROOT")
        if other and (not Path(other).is_absolute() or not home.samefile(other)):
            raise ValueError("ANDROID_SDK_ROOT disagrees with ANDROID_HOME")
        if args.command == "inventory":
            sys.stdout.buffer.write(inventory(home))
        else:
            verify(home, args.digest)
    except (OSError, ValueError) as error:
        print(f"Android SDK {args.command} failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
