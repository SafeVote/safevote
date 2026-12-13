"""Reconstruct the Git SHA-1 tree of an extracted GitHub Action without running Git."""
import hashlib
import os
from pathlib import Path
import stat

from kit_source import _object_id


def _blob(parent, name):
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            raise ValueError(f"Unexpected action tree entry: {name!r}")
        digest = hashlib.sha1(b"blob %d\0" % info.st_size)
        count = 0
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            count += len(chunk)
            digest.update(chunk)
        if count != info.st_size:
            raise ValueError(f"Action file changed length: {name!r}")
        mode = b"100755" if info.st_mode & stat.S_IXUSR else b"100644"
        return mode, digest.digest()


def _directory(fd):
    entries = []
    for name in os.listdir(fd):
        mode = os.stat(name, dir_fd=fd, follow_symlinks=False).st_mode
        raw_name = os.fsencode(name)
        if stat.S_ISDIR(mode):
            child = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            try:
                oid = _directory(child)
            finally:
                os.close(child)
            mode_bytes = b"40000"
            sort_key = raw_name + b"/"
        elif stat.S_ISREG(mode):
            mode_bytes, oid = _blob(fd, name)
            sort_key = raw_name
        else:
            raise ValueError(f"Unexpected action tree entry: {name!r}")
        entries.append((sort_key, mode_bytes + b" " + raw_name + b"\0" + oid))
    return _object_id("sha1", b"tree", b"".join(entry for _, entry in sorted(entries)))


def tree_id(root: Path) -> str:
    """Return a tree ID, treating each directory as a Git tree and refusing links."""
    if not stat.S_ISDIR(root.lstat().st_mode):
        raise ValueError(f"Expected an action tree directory: {root}")
    fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        return _directory(fd).hex()
    finally:
        os.close(fd)
