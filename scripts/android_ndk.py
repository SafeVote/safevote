#!/usr/bin/env python3
"""Inventory the installed CC_ANDROID toolchain for the optional arm64 API 28 link."""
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

REVISION = "27.3.13750724"
TARGET = "aarch64-linux-android28"
TOOLS = (TARGET + "-clang", TARGET + "-clang++", "clang", "clang++", "ld.lld",
         "llvm-nm", "llvm-readelf")
SYSROOT = ("include/android/api-level.h", "include/c++/v1/vector", "include/jni.h",
           "lib/aarch64-linux-android/28/libc.so", "lib/aarch64-linux-android/libc++_static.a")


def _properties(home: Path) -> str:
    path = home / "source.properties"
    if path.lstat().st_nlink != 1:
        raise ValueError("Linked NDK properties")
    with kit_inventory._regular(path) as stream:
        data = stream.read(65537)
    if len(data) > 65536:
        raise ValueError("Oversized NDK properties")
    lines = data.decode("ascii").splitlines()
    for key, expected in (("Pkg.Desc", "Android NDK"), ("Pkg.Revision", REVISION)):
        values = [value.strip() for name, _, value in (line.partition("=") for line in lines)
                  if name.strip() == key]
        if values != [expected]:
            raise ValueError(f"Expected one NDK {key} = {expected}")
    return hashlib.sha256(data).hexdigest()


def _check_link(name, links, directories, files):
    # Resolve against the enumerated tree only. LLVM uses chains such as
    # clang++ -> clang -> clang-18. Never read through an unapproved link.
    remaining = list(reversed(Path(name).parts))
    current = []
    hops = 0
    while remaining:
        part = remaining.pop()
        if part == "..":
            if not current:
                raise ValueError(f"External NDK link: {name}")
            current.pop()
            continue
        path = "/".join((*current, part))
        if path in links:
            hops += 1
            target = Path(links[path])
            if target.is_absolute() or hops > 40:
                raise ValueError(f"External or cyclic NDK link: {name}")
            remaining.extend(reversed(target.parts))
        elif path in directories:
            current.append(part)
        elif remaining or path not in files:
            raise ValueError(f"Broken NDK link: {name}")


def inventory(cc: Path) -> bytes:
    """Hash the selected host prebuilt tree without invoking any of its tools."""
    system, arch = kit_inventory._host()
    # The macOS toolchain uses the same directory name on Apple Silicon.
    tag = "darwin-x86_64" if system == "Darwin" else "linux-x86_64"
    suffix = ("toolchains", "llvm", "prebuilt", tag, "bin", TARGET + "-clang")
    if not cc.is_absolute() or ".." in cc.parts or cc.parts[-6:] != suffix:
        raise ValueError(f"Set CC_ANDROID to the absolute NDK {'/'.join(suffix)} driver")
    home = kit_mirror._direct(cc.parents[5])
    root = kit_mirror._direct(cc.parents[1])
    properties = _properties(home)
    directories, files, links, executables = set(), {}, {}, []
    pending = [root]
    while pending:
        for path in pending.pop().iterdir():
            name = path.relative_to(root).as_posix()
            info = path.lstat()
            if stat.S_ISDIR(info.st_mode):
                directories.add(name)
                pending.append(path)
            elif stat.S_ISLNK(info.st_mode):
                links[name] = os.readlink(path)
            elif stat.S_ISREG(info.st_mode) and info.st_nlink == 1:
                digest = hashlib.sha256()
                with kit_inventory._regular(path) as stream:
                    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                        digest.update(chunk)
                files[name] = digest.hexdigest()
                if info.st_mode & 0o111:
                    executables.append(name)
            else:
                raise ValueError(f"Unexpected NDK entry: {name}")

    for name in links:
        _check_link(name, links, directories, files)
    for name in TOOLS:
        path = root / "bin" / name
        if not path.is_file() or not path.stat().st_size or not os.access(path, os.X_OK):
            raise ValueError(f"Expected executable NDK tool: {name}")
    for name in SYSROOT:
        path = root / "sysroot/usr" / name
        if not path.is_file() or not path.stat().st_size:
            raise ValueError(f"Missing or empty NDK sysroot input: {name}")

    result = dict(version=1, platform=system, arch=arch, hostTag=tag, target=TARGET,
                  revision=REVISION, properties=properties, links=links, files=files,
                  directories=sorted(directories), executables=sorted(executables))
    return (json.dumps(result, sort_keys=True, separators=(",", ":")) + "\n").encode("ascii")


def verify(cc: Path, expected: str) -> None:
    if not re.fullmatch("[0-9a-f]{64}", expected):
        raise ValueError("Expected a lowercase Android NDK inventory SHA-256")
    if hashlib.sha256(inventory(cc)).hexdigest() != expected:
        raise ValueError("Android NDK inventory differs from the approved digest")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("inventory", help="Print the canonical JSON inventory to stdout")
    commands.add_parser("verify", help="Check a separately approved inventory digest").add_argument("digest")
    args = parser.parse_args()
    try:
        cc = Path(os.environ.get("CC_ANDROID", ""))
        if "LLVM_NM" in os.environ and Path(os.environ["LLVM_NM"]) != cc.parent / "llvm-nm":
            raise ValueError("Unset LLVM_NM or select the same NDK's llvm-nm")
        if args.command == "inventory":
            sys.stdout.buffer.write(inventory(cc))
        else:
            verify(cc, args.digest)
    except (OSError, ValueError) as error:
        print(f"Android NDK {args.command} failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
