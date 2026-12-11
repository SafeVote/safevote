#!/usr/bin/env python3
"""Fetch pinned Android Maven inputs once, then verify or stage them offline."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
import hashlib
from http.client import HTTPException
import os
from pathlib import Path
import re
import stat
import sys
import tempfile
from typing import Optional
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, build_opener

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kit_mirror

MANIFEST = Path(__file__).resolve().parents[1] / "ui/kotlin/maven.sha256"
GOOGLE = "https://dl.google.com/dl/android/maven2/"
CENTRAL = "https://repo.maven.apache.org/maven2/"
MIRROR = "https://maven-central.storage-download.googleapis.com/maven2/"
MAX_BYTES = 128 * 1024 * 1024  # Per artifact, including untrusted network responses.


def _relative(url: str) -> Path:
    for origin in (GOOGLE, CENTRAL):
        if url.startswith(origin):
            parts = url[len(origin):].split("/")
            if len(parts) >= 4 and all(re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.+-]*", part)
                                       for part in parts):
                return Path(*parts)
    raise ValueError("Expected a canonical Google or Central Maven artifact URL")


def manifest(manifest_path: Optional[Path] = None) -> dict[str, str]:
    """The reviewed, ordered URL list is the only source of repository paths."""
    path = kit_mirror._direct(MANIFEST if manifest_path is None else manifest_path)
    if not stat.S_ISREG(path.lstat().st_mode):
        raise ValueError("Expected a regular Maven manifest")
    pins = {}
    paths = set()
    previous = ""
    for line in path.read_bytes().decode("ascii").splitlines(keepends=True):
        match = re.fullmatch(r"([0-9a-f]{64})  (\S+)\n", line)
        if not match:
            raise ValueError("Expected a SHA-256, two spaces, an artifact URL and LF")
        digest, url = match.groups()
        relative = _relative(url).as_posix().lower()
        if url <= previous or relative in paths:
            raise ValueError("Maven URLs must be strictly sorted with distinct local paths")
        paths.add(relative)
        pins[url] = digest
        previous = url
    if not pins:
        raise ValueError("Empty Maven manifest")
    return pins


def _new(path: Path):
    return os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb")


def _digest(source, output=None) -> str:
    digest = hashlib.sha256()
    size = 0
    for chunk in iter(lambda: source.read(1024 * 1024), b""):
        size += len(chunk)
        if size > MAX_BYTES:
            raise ValueError("Oversized Maven artifact")
        digest.update(chunk)
        if output is not None:
            output.write(chunk)
    return digest.hexdigest()


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def download(url: str, path: Path) -> str:
    with build_opener(NoRedirect()).open(url, timeout=60) as response:
        if response.status != 200:
            raise ValueError("Expected a complete Maven response")
        with _new(path) as output:
            return _digest(response, output)


def _fetch(root: Path, pins: dict[str, str]) -> None:
    def collect(url):
        target = root / _relative(url)
        if url.startswith(CENTRAL):
            try:
                digest = download(MIRROR + url[len(CENTRAL):], target)
            except HTTPError as error:
                # The public mirror can lag Central. Never retry an untrusted
                # redirect, incomplete transfer or wrong digest elsewhere.
                if not 400 <= error.code < 600:
                    raise
                error.close()
                digest = download(url, target)
        else:
            digest = download(url, target)
        if digest != pins[url]:
            raise ValueError(f"Maven SHA-256 mismatch for {url}")

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(collect, pins))


def _inspect(root: Path, pins: dict[str, str], copy: Optional[Path] = None) -> None:
    """Reject extra directories too. Only open regular, single-link artifacts."""
    expected = {_relative(url): digest for url, digest in pins.items()}
    directories = {parent for item in expected for parent in item.parents}
    if not stat.S_ISDIR(root.lstat().st_mode):
        raise ValueError("Expected a Maven repository directory")

    def fail(error):
        raise error

    for directory, dirs, files, fd in os.fwalk(root, onerror=fail, follow_symlinks=False):
        here = Path(directory).relative_to(root)
        if here not in directories:
            raise ValueError(f"Unexpected Maven directory: {here}")
        directories.remove(here)
        for name in dirs:
            if not stat.S_ISDIR(os.stat(name, dir_fd=fd, follow_symlinks=False).st_mode):
                raise ValueError("Unexpected Maven directory link")
        for name in files:
            item = here / name
            if item not in expected:
                raise ValueError(f"Unexpected Maven file: {item}")
            if not stat.S_ISREG(os.stat(name, dir_fd=fd, follow_symlinks=False).st_mode):
                raise ValueError(f"Unexpected Maven file type: {item}")
            flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
            with os.fdopen(os.open(name, flags, dir_fd=fd), "rb") as source:
                info = os.fstat(source.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                    raise ValueError(f"Expected an independent regular file: {item}")
                with (_new(copy / item) if copy else nullcontext()) as output:
                    if _digest(source, output) != expected.pop(item):
                        raise ValueError(f"Maven SHA-256 mismatch for {item}")
    if directories or expected:
        raise ValueError("Incomplete Maven repository")


def verify(directory: Path, manifest_path: Optional[Path] = None) -> None:
    _inspect(kit_mirror._direct(directory), manifest(manifest_path))


def _publish(dest: Path, source: Optional[Path], manifest_path: Optional[Path]) -> None:
    pins = manifest(manifest_path)
    dest = kit_mirror._direct(dest)
    if os.path.lexists(dest):
        raise ValueError("Choose a new Maven directory")
    if source and any(p.exists() and p.samefile(source) for p in dest.parents):
        raise ValueError("Stage outside the Maven source")
    parent = dest.parent
    parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd = os.open(parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        with tempfile.TemporaryDirectory(dir=parent) as temp:
            root = Path(temp) / "maven"
            root.mkdir(mode=0o700)
            for url in pins:
                for directory in reversed(_relative(url).parents):
                    (root / directory).mkdir(mode=0o700, exist_ok=True)
            if source is None:
                _fetch(root, pins)
            else:
                _inspect(source, pins, root)
            _inspect(root, pins)
            if not os.path.samestat(os.fstat(fd), parent.lstat()):
                raise ValueError("Maven destination parent changed")
            kit_mirror._publish(fd, root.relative_to(parent), dest.name)
    finally:
        os.close(fd)


def fetch(dest: Path, manifest_path: Optional[Path] = None) -> None:
    _publish(dest, None, manifest_path)


def stage(source: Path, dest: Path, manifest_path: Optional[Path] = None) -> None:
    _publish(dest, kit_mirror._direct(source), manifest_path)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("fetch", help="Download the pinned Maven repository").add_argument("dest", type=Path)
    commands.add_parser("verify", help="Verify a local Maven repository").add_argument("directory", type=Path)
    staging = commands.add_parser("stage", help="Verify and publish a new private offline copy")
    staging.add_argument("source", type=Path)
    staging.add_argument("dest", type=Path)
    args = parser.parse_args()
    try:
        if args.command == "verify":
            verify(args.directory)
        elif args.command == "fetch":
            fetch(args.dest)
        else:
            stage(args.source, args.dest)
    except (OSError, ValueError, HTTPException) as error:
        print(f"Android Maven {args.command} failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
