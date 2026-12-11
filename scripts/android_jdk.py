#!/usr/bin/env python3
"""Report the installed JDK 17 or check it against a separately approved inventory."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kit_inventory
import kit_mirror

# Temurin's Debian package replaces this one bundled file with the
# distribution-managed trust store. Bind both the link and its target bytes.
ADOPTIUM_CERTS = Path("/etc/ssl/certs/adoptium/cacerts")
TOOLS = ("java", "javac", "jar", "jlink", "jmod")


def _identity(home: Path, system: str, arch: str) -> dict[str, str]:
    with kit_inventory._regular(home / "release") as stream:
        data = stream.read(65537)
    if len(data) > 65536:
        raise ValueError("Oversized JDK release file")
    fields = {}
    for line in data.decode("utf-8").splitlines():
        match = re.fullmatch(r'([A-Z][A-Z0-9_]*)="([^"\x00-\x1f]*)"', line)
        if not match or match[1] in fields:
            raise ValueError("Malformed or duplicate JDK release field")
        fields[match[1]] = match[2]
    keys = ("JAVA_VERSION", "JAVA_RUNTIME_VERSION", "IMPLEMENTOR", "OS_NAME", "OS_ARCH")
    if not all(fields.get(key) for key in keys):
        raise ValueError("Incomplete JDK release identity")
    version = fields["JAVA_VERSION"]
    if (not re.fullmatch(r"17(?:\.[0-9]+)*", version)
            or not re.fullmatch(re.escape(version) + r"(?:[+-].*)?", fields["JAVA_RUNTIME_VERSION"])
            or fields.get("IMAGE_TYPE", "JDK") != "JDK"):
        raise ValueError("Expected a JDK 17 distribution")
    machine = {"amd64": "x86_64", "aarch64": "arm64"}.get(fields["OS_ARCH"], fields["OS_ARCH"])
    if machine != arch or fields["OS_NAME"] != system:
        raise ValueError("JDK release does not match the build host")
    return {key: fields[key] for key in keys}


def _target(home: Path, path: Path, system: str, links: dict[str, str]) -> Path:
    name = path.relative_to(home).as_posix()
    text = os.readlink(path)
    links[name] = text
    if system == "Linux" and name == "lib/security/cacerts" and text == str(ADOPTIUM_CERTS):
        return kit_mirror._direct(ADOPTIUM_CERTS)
    # Support direct relative links such as src.zip -> lib/src.zip. Reject
    # redirected directories, chains, dangling links and paths outside the JDK.
    if os.path.isabs(text):
        raise ValueError(f"External JDK link: {name}")
    target = path.parent
    for part in Path(text).parts:
        if part == ".." and target == home:
            raise ValueError(f"External JDK link: {name}")
        target = target.parent if part == ".." else target / part
    # Check the actual path too. A missing component before ".." makes
    # the link unusable even if its normalized target exists.
    if not path.is_file():
        raise ValueError(f"Broken JDK link: {name}")
    return kit_mirror._direct(path.parent / text)


def inventory(home: Path) -> bytes:
    """Inspect the installation without running any of its programs."""
    if not home.is_absolute():
        raise ValueError("Set JAVA_HOME to an absolute JDK path")
    home = kit_mirror._direct(home)
    system, arch = kit_inventory._host()
    release = _identity(home, system, arch)
    jvm = "lib/server/libjvm." + ("dylib" if system == "Darwin" else "so")
    required = {jvm, "lib/modules", "lib/security/cacerts", "jmods/java.base.jmod",
                "jmods/jdk.compiler.jmod", *("bin/" + tool for tool in TOOLS)}
    directories, files, executables, links = [], {}, [], {}
    pending = [home]
    while pending:
        for path in pending.pop().iterdir():
            name = path.relative_to(home).as_posix()
            info = path.lstat()
            if stat.S_ISDIR(info.st_mode):
                directories.append(name)
                pending.append(path)
                continue
            if stat.S_ISLNK(info.st_mode):
                path = _target(home, path, system, links)
                info = path.lstat()
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                raise ValueError(f"Expected regular JDK file: {name}")
            digest = hashlib.sha256()
            with kit_inventory._regular(path) as stream:
                for block in iter(lambda: stream.read(1024 * 1024), b""):
                    digest.update(block)
            files[name] = digest.hexdigest()
            if info.st_size:
                required.discard(name)
            if info.st_mode & 0o111:
                executables.append(name)
    if required:
        raise ValueError(f"Missing or empty JDK input: {min(required)}")
    if any(not os.access(home / "bin" / name, os.X_OK) for name in TOOLS):
        raise ValueError("Expected executable JDK tools")
    result = dict(version=1, platform=system, arch=arch, release=release, links=links,
                  directories=sorted(directories), files=files, executables=sorted(executables))
    return (json.dumps(result, sort_keys=True, separators=(",", ":")) + "\n").encode("ascii")


def verify(home: Path, expected: str) -> None:
    if not re.fullmatch("[0-9a-f]{64}", expected):
        raise ValueError("Expected an independently approved JDK inventory SHA-256")
    if hashlib.sha256(inventory(home)).hexdigest() != expected:
        raise ValueError("JDK inventory differs from the approved digest")
    # Gradle checks JAVA_HOME. The SDK's apksigner script invokes java via PATH.
    java = shutil.which("java")
    if not java or not Path(java).is_absolute() or not (home / "bin/java").samefile(java):
        raise ValueError("Put JAVA_HOME/bin first on PATH")
    if os.access(home / "jre/sh/java", os.X_OK):
        raise ValueError("Unexpected alternate Gradle Java launcher")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("inventory", help="Print local facts only, without granting approval")
    commands.add_parser("verify", help="Require the approved inventory digest").add_argument("digest")
    args = parser.parse_args()
    try:
        home = Path(os.environ.get("JAVA_HOME", ""))
        if args.command == "inventory":
            sys.stdout.buffer.write(inventory(home))
        else:
            verify(home, args.digest)
    except (OSError, ValueError) as error:
        print(f"Android JDK {args.command} failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
