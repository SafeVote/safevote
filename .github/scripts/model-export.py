#!/usr/bin/env python3
"""Fetch the pinned TLA+ exporter, or compare using only supplied archives."""
import argparse
import hashlib
import os
from pathlib import Path
import platform
import socket
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
APALACHE = "0.62.4"
JAVA = "21.0.13.1"
RUNTIMES = {
    ("Linux", "x86_64"): ("x64_linux", "18f44fab9065217f3ba61d0eef8a7b5f3c3713aa7293001b0d4ac10ede3850f0"),
    ("Darwin", "arm64"): ("aarch64_mac", "848feb1906c7de79de4f8391636042193fbd46eff86e26299506c4656f62c260"),
}


def assets():
    machine, digest = RUNTIMES[platform.system(), platform.machine()]
    return [
        ("apalache.tgz", f"https://github.com/apalache-mc/apalache/releases/download/v{APALACHE}/apalache.tgz",
         "8ac8488422c30d552735bae11b92a2d014d8e02e8608702acc08f9a2d8a9abb2"),
        ("temurin.tgz", f"https://github.com/adoptium/temurin21-binaries/releases/download/"
         f"jdk-{JAVA}%2B2/OpenJDK21U-jre_{machine}_hotspot_{JAVA}_2.tar.gz", digest),
    ]


def check(stream, name, digest):
    hashed = hashlib.sha256()
    for block in iter(lambda: stream.read(1 << 20), b""):
        hashed.update(block)
    if hashed.hexdigest() != digest:
        raise ValueError(f"Wrong SHA-256 for {name}")
    print(f"Verified {name} {digest}", flush=True)


def fetch(directory):
    directory.mkdir(mode=0o700)
    for name, url, digest in assets():
        path = directory / name
        subprocess.run(["curl", "--fail", "--location", "--silent", "--show-error",
                        "--proto", "=https", "--retry", "2", "--output", path, url], check=True)
        with path.open("rb") as stream:
            check(stream, name, digest)


def compare(directory, output, node):
    if platform.system() == "Linux" and {name for _, name in socket.if_nameindex()} != {"lo"}:
        raise ValueError("A private network namespace with only loopback is required")
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        home = work / "home"
        dist = home / ".quint" / f"apalache-dist-{APALACHE}"
        dist.mkdir(parents=True)
        for name, _, digest in assets():
            path = directory / name
            with path.open("rb") as archive:
                check(archive, name, digest)
                archive.seek(0)
                subprocess.run(["tar", "-xzf", "-", "-C", dist if name == "apalache.tgz" else work],
                               stdin=archive, check=True)
        java_home = work / f"jdk-{JAVA}+2-jre"
        if platform.system() == "Darwin":
            java_home /= "Contents/Home"
        env = {"HOME": str(home), "JAVA_HOME": str(java_home), "TMPDIR": str(work),
               "PATH": f"{java_home}/bin:/usr/bin:/bin", "LANG": "C", "TZ": "UTC"}
        # A Linux job starts with a newly created namespace. Pick an unused
        # port there so Quint launches the verified Apalache itself.
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        quint = ROOT / "specs/node_modules/@informalsystems/quint/dist/src/cli.js"
        raw = subprocess.run([node, quint, "compile", "--target", "tlaplus",
                              "--server-endpoint", f"127.0.0.1:{port}", "--apalache-version", APALACHE,
                              ROOT / "specs/witness.qnt", "--main", "witness"],
                             cwd=work, env=env, check=True, stdout=subprocess.PIPE, timeout=180).stdout
        compare_output(raw, output, ROOT / "specs/tla/witness.tla")


def compare_output(raw, output, expected):
    # Quint also writes progress lines before the module. Compare every
    # byte from its sole module header, including the final newline.
    lines = raw.splitlines(keepends=True)
    headers = [i for i, line in enumerate(lines) if line.startswith(b"---") and b" MODULE " in line]
    if len(headers) != 1:
        raise ValueError("Expected one exported TLA+ module")
    exported = b"".join(lines[headers[0]:])
    with output.open("xb") as stream:
        stream.write(exported)
    if exported != expected.read_bytes():
        raise ValueError("Export differs from specs/tla/witness.tla")
    print(f"Matched witness.tla {len(exported)} bytes SHA-256 {hashlib.sha256(exported).hexdigest()}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("fetch").add_argument("directory", type=Path)
    run = commands.add_parser("compare")
    run.add_argument("directory", type=Path)
    run.add_argument("output", type=Path)
    run.add_argument("node", type=Path)
    args = parser.parse_args()
    if args.command == "fetch":
        fetch(args.directory)
    else:
        compare(args.directory.resolve(), args.output.resolve(), args.node.resolve(strict=True))


if __name__ == "__main__":
    main()
