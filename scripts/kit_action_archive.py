"""Restore a SHA-256-pinned GitHub Actions source archive into a new directory."""
import gzip
import hashlib
import io
import os
from pathlib import Path
import re
import shutil
import stat
import tarfile
import zlib

MAX_COMPRESSED = 16 * 1024 * 1024
MAX_TAR = 64 * 1024 * 1024
MAX_FILE = 16 * 1024 * 1024
MAX_MEMBERS = 4096


def _read(archive, digest):
    fd = os.open(archive, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as source:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_COMPRESSED:
            raise ValueError("Expected a bounded, regular action archive")
        raw = source.read(MAX_COMPRESSED + 1)
    if len(raw) > MAX_COMPRESSED or hashlib.sha256(raw).hexdigest() != digest.lower():
        raise ValueError("Action archive SHA-256 mismatch")
    with gzip.GzipFile(fileobj=io.BytesIO(raw)) as stream:
        expanded = stream.read(MAX_TAR + 1)
    if len(expanded) > MAX_TAR:
        raise ValueError("Action tar exceeds the expanded size limit")
    return io.BytesIO(expanded)


def _component(part):
    # The pinned action trees use portable ASCII names. Exclude ambiguous
    # Windows names even when running on a case-sensitive Unix host.
    return (0 < len(part) <= 255 and part.isascii() and part.isprintable()
            and not part.endswith((" ", "."))
            and not any(c in '<>:"\\|?*' for c in part)
            and not re.fullmatch(r"(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?", part, re.I))


def _tree(tar, prefix, revision):
    seen = set()
    dirs = {()}
    files = {}
    spelling = {}
    for member in tar:
        if len(seen) >= MAX_MEMBERS:
            raise ValueError("Too many action archive entries")
        parts = member.name.split("/")
        if (parts[0] != prefix or len(parts) > 64 or len(member.name) > 4096
                or not all(_component(part) for part in parts)):
            raise ValueError(f"Invalid action archive path: {member.name!r}")
        path = tuple(parts[1:])
        if path in seen:
            raise ValueError(f"Duplicate action archive entry: {member.name!r}")
        seen.add(path)
        if (member.type not in (tarfile.REGTYPE, tarfile.AREGTYPE, tarfile.DIRTYPE)
                or member.sparse is not None or member.linkname
                or member.size < 0 or member.size > MAX_FILE
                or (member.isdir() and member.size != 0)
                or (not member.isdir() and not path)):
            raise ValueError(f"Invalid action archive member: {member.name!r}")
        if member.pax_headers.get("comment", revision) != revision:
            raise ValueError("Action archive revision comment mismatch")
        for depth in range(1, len(path) + 1):
            ancestor = path[:depth]
            folded = tuple(x.lower() for x in ancestor)
            if spelling.setdefault(folded, ancestor) != ancestor or ancestor in files:
                raise ValueError(f"Conflicting action archive path: {member.name!r}")
            if depth < len(path) or member.isdir():
                dirs.add(ancestor)
        if not member.isdir():
            if path in dirs:
                raise ValueError(f"File conflicts with action directory: {member.name!r}")
            files[path] = member
    # tarfile stops at the first end block and may silently accept a bad
    # subsequent header. Check that only complete zero padding remains.
    tar.fileobj.seek(tar.offset)
    trailer = tar.fileobj.read()
    if not files or len(trailer) < 1024 or len(trailer) % 512 or any(trailer):
        raise ValueError("Invalid action archive ending or empty tree")
    return dirs, files


def restore(archive: Path, dest: Path, repo: str, revision: str, digest: str) -> None:
    """Check the compressed bytes and unpack repo-revision/ into a new dest."""
    if (not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", repo)
            or not re.fullmatch(r"[0-9a-f]{40}", revision)
            or not re.fullmatch(r"[0-9a-fA-F]{64}", digest)):
        raise ValueError("Invalid action archive pin")
    try:
        data = _read(archive, digest)
        with tarfile.open(fileobj=data, mode="r:", encoding="utf-8", errors="strict") as tar:
            dirs, files = _tree(tar, f"{repo}-{revision}", revision)
            # mkdir claims the destination exclusively. Never remove an
            # earlier installation or follow an existing destination link.
            dest.mkdir(mode=0o700)
            try:
                for path in sorted(dirs - {()}):
                    folder = dest.joinpath(*path)
                    folder.mkdir(mode=0o700)
                    folder.chmod(0o755)
                for path, member in files.items():
                    target = dest.joinpath(*path)
                    with tar.extractfile(member) as source, target.open("xb") as output:
                        shutil.copyfileobj(source, output)
                    target.chmod(0o755 if member.mode & 0o111 else 0o644)
                dest.chmod(0o755)
            except BaseException:
                shutil.rmtree(dest)
                raise
    except (tarfile.TarError, gzip.BadGzipFile, zlib.error, EOFError, UnicodeError) as exc:
        raise ValueError("Invalid action archive encoding") from exc
