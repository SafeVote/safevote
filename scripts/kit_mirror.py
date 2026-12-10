"""Transfer an inventory-pinned release kit without acquiring or signing anything."""
import ctypes
import os
from pathlib import Path
import shutil
import stat
import sys
import tempfile

import kit_inventory


def _direct(path: Path) -> Path:
    # Reject redirects before resolving '..' or case aliases. The system
    # temporary directories on macOS live under /private.
    path = Path.cwd() / path
    for part in (path, *path.parents):
        if part.is_symlink():
            if (sys.platform == "darwin" and str(part) in ("/tmp", "/var")
                    and part.resolve() == Path("/private") / part.name):
                continue
            raise ValueError(f"Release kit paths must not use symlinks: {part}")
    return path.resolve()


def _copy(source: Path, stage: Path) -> None:
    # Never link to a source inode or preserve permissions and extended
    # attributes from removable storage. Copy the inventory like any other file.
    for directory, _, names, fd in os.fwalk(source, follow_symlinks=False):
        target = stage / Path(directory).relative_to(source)
        target.mkdir(mode=0o700)
        for name in names:
            flags = os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW
            with os.fdopen(os.open(name, flags, dir_fd=fd), "rb") as src:
                if not stat.S_ISREG(os.fstat(src.fileno()).st_mode):
                    raise ValueError("Expected a regular kit file")
                with (target / name).open("xb") as out:
                    shutil.copyfileobj(src, out, length=1024 * 1024)


def _publish(parent: int, staged: Path, name: str) -> None:
    # Path.rename can replace an empty directory created during verification.
    # Use the host's atomic exclusive rename, or fail closed if unavailable.
    libc = ctypes.CDLL(None, use_errno=True)
    if sys.platform == "darwin":
        rename, flag = getattr(libc, "renameatx_np", None), 4  # RENAME_EXCL
    else:
        rename, flag = getattr(libc, "renameat2", None), 1  # RENAME_NOREPLACE
    if rename is None:
        raise OSError("This host lacks atomic no-replace directory rename")
    rename.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    if rename(parent, os.fsencode(staged), parent, os.fsencode(name), flag) != 0:
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error), name)


def copy_verified(source: Path, destination: Path, digest: str) -> str:
    """Publish a new, independent copy only after both inventories match the pin."""
    source = _direct(source)
    destination = _direct(destination)
    if os.path.lexists(destination):
        raise ValueError("Choose a new mirror directory")
    commit = kit_inventory.verify(source, digest)
    if any(p.exists() and p.samefile(source) for p in destination.parents):
        raise ValueError("The mirror must be outside the source kit")
    parent = destination.parent
    parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd = os.open(parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        with tempfile.TemporaryDirectory(dir=parent) as temp:
            stage = Path(temp) / "kit"
            _copy(source, stage)
            if kit_inventory.verify(stage, digest) != commit:
                raise ValueError("Mirrored commit differs from source")
            if not os.path.samestat(os.fstat(fd), parent.lstat()):
                raise ValueError("Mirror parent changed during transfer")
            _publish(fd, stage.relative_to(parent), destination.name)
    finally:
        os.close(fd)
    return commit
