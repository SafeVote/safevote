#!/usr/bin/env python3
"""Compare the Gradle launcher and installed distribution against the project's pinned ZIP."""
import argparse
import hashlib
import os
from pathlib import Path
import stat
import sys
from zipfile import BadZipFile, ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kit_android
import kit_inventory
import kit_mirror


def _digest(stream) -> str:
    digest = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        digest.update(block)
    return digest.hexdigest()


def _compare(root: Path, archive: ZipFile) -> None:
    # Only the local traversal supplies filesystem paths. No extraction or
    # execution, including for an archive with duplicate or unexpected names.
    entries = {entry.filename: entry for entry in archive.infolist()}
    if len(entries) != len(archive.infolist()):
        raise ValueError("Repeated Gradle ZIP entry")
    prefix = kit_android.GRADLE.removesuffix("-bin.zip")
    pending = [root]
    while pending:
        path = pending.pop()
        info = path.lstat()
        directory = stat.S_ISDIR(info.st_mode)
        name = (Path(prefix) / path.relative_to(root)).as_posix() + ("/" if directory else "")
        entry = entries.pop(name, None)
        if not entry or stat.S_IFMT(info.st_mode) != stat.S_IFMT(entry.external_attr >> 16):
            raise ValueError(f"Unexpected Gradle entry: {name}")
        if directory:
            pending.extend(path.iterdir())
            continue
        if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or
                bool(info.st_mode & 0o111) != bool((entry.external_attr >> 16) & 0o111)):
            raise ValueError(f"Invalid Gradle file or executable flag: {name}")
        with kit_inventory._regular(path) as actual, archive.open(entry) as expected:
            if info.st_size != entry.file_size or _digest(actual) != _digest(expected):
                raise ValueError(f"Changed Gradle file: {name}")
    if entries:
        raise ValueError(f"Missing Gradle entry: {min(entries)}")


def verify(source: Path, archive: Path, launcher: Path) -> None:
    if not launcher.is_absolute() or launcher.parts[-2:] != ("bin", "gradle"):
        raise ValueError("Set GRADLE to the absolute path of the distribution's bin/gradle")
    launcher = kit_mirror._direct(launcher)
    if not os.access(launcher, os.X_OK):
        raise ValueError("Expected an executable Gradle launcher")
    _, pin = kit_android._pins(source)
    archive = kit_android._regular(archive)
    with kit_inventory._regular(archive) as stream:
        if _digest(stream) != pin:
            raise ValueError("Gradle ZIP differs from the source pin")
        stream.seek(0)
        with ZipFile(stream) as distribution:
            _compare(launcher.parent.parent, distribution)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("launcher", type=Path)
    args = parser.parse_args()
    try:
        verify(Path(__file__).resolve().parents[1], args.archive, args.launcher)
    except (OSError, ValueError, BadZipFile) as error:
        print(f"Gradle verification failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
