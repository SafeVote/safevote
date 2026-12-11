"""Bind an offline kit to an independently retained inventory digest."""
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import stat


def _host():
    system, arch = platform.system(), platform.machine()
    if arch == "aarch64":
        arch = "arm64"
    if system not in ("Linux", "Darwin") or arch not in ("x86_64", "arm64"):
        raise ValueError(f"Unsupported kit host: {system} {arch}")
    return system, arch


def isolated_linux():
    interfaces = Path("/proc/net/dev").read_text().splitlines()[2:]
    return {line.split(":", 1)[0].strip() for line in interfaces} == {"lo"}


def _regular(path):
    if not stat.S_ISREG(path.lstat().st_mode):
        raise ValueError(f"Expected regular kit file: {path}")
    return os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb")


def _inventory(kit, commit, host):
    if not isinstance(commit, str) or not re.fullmatch(r"(?:[0-9a-f]{40}|[0-9a-f]{64})", commit):
        raise ValueError("Expected a full lowercase Git commit ID")
    system, arch = host
    directories = []
    files = {}

    pending = [kit]
    while pending:
        for path in pending.pop().iterdir():
            relative = path.relative_to(kit).as_posix()
            if relative == "inventory.json":
                continue
            if stat.S_ISDIR(path.lstat().st_mode):
                directories.append(relative)
                pending.append(path)
            else:
                digest = hashlib.sha256()
                with _regular(path) as stream:
                    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                        digest.update(chunk)
                files[relative] = digest.hexdigest()

    manifest = dict(version=1, platform=system, arch=arch, commit=commit,
                    directories=sorted(directories), files=files)
    return (json.dumps(manifest, sort_keys=True, separators=(",", ":")) + "\n").encode("ascii")


def _path(kit):
    if not stat.S_ISDIR(kit.lstat().st_mode):
        raise ValueError("Expected kit directory")
    return kit / "inventory.json"


def write(kit: Path, commit: str) -> str:
    """Create inventory.json once and return its lowercase SHA-256 digest."""
    path = _path(kit)
    data = _inventory(kit, commit, _host())
    with path.open("xb") as stream:
        stream.write(data)
    return hashlib.sha256(data).hexdigest()


def verify(kit: Path, expected: str) -> str:
    """Verify the pinned inventory and the complete local tree, returning the commit."""
    if not isinstance(expected, str) or not re.fullmatch(r"[0-9a-f]{64}", expected):
        raise ValueError("Expected a lowercase inventory SHA-256 digest")
    host = _host()
    with _regular(_path(kit)) as stream:
        data = stream.read()
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError("Kit inventory digest mismatch")
    try:
        commit = json.loads(data.decode("ascii"))["commit"]
    except (ValueError, KeyError, TypeError, RecursionError) as error:
        raise ValueError("Malformed kit inventory") from error
    # Rebuild from local entries only. Never open a path supplied by the JSON.
    # Byte equality also rejects duplicate keys, extra fields and alternate encodings.
    if data != _inventory(kit, commit, host):
        raise ValueError("Kit contents, host or inventory format mismatch")
    return commit
