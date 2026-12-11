#!/usr/bin/env python3
"""Prepare pinned HACL* sources or compare an upstream Nix dist.tar.gz offline."""

import argparse
import hashlib
import io
from pathlib import Path, PurePosixPath
import runpy
import shutil
import tarfile


build = runpy.run_path(str(Path(__file__).with_name("build.py")))
PREFIX = f"hacl-star-{build['HACL']}/"


def inventory(archive, prefix="", prepare=None):
    """Compare contents by canonical name, never by tar order or filesystem metadata."""
    files = {}
    seen = set()
    for member in archive:
        path = member.name
        if member.isdir() and (prepare is None or path == prefix.rstrip("/")):
            continue
        if not path.startswith(prefix):
            raise ValueError(f"Unexpected root: {path!r}")
        name = path[len(prefix):]
        parts = PurePosixPath(name).parts
        if not parts or name != "/".join(parts) or name.startswith("/") or ".." in parts or name in seen:
            raise ValueError(f"Ambiguous path: {name!r}")
        seen.add(name)
        # The upstream Nix source filter retains directories, including
        # those whose generated contents are all excluded.
        if prepare is not None:
            target = prepare / name
            directory = target if member.isdir() else target.parent
            directory.mkdir(parents=True, exist_ok=True)
        if member.isdir():
            continue
        if not member.isfile():
            raise ValueError(f"Not a regular file: {name!r}")
        # The flake needs the top-level dist templates, but its source filter
        # excludes the generated files under them.
        stage = prepare is not None and not (parts[0] == "dist" and len(parts) > 2)
        compare = (name == "dist/LICENSE.txt" or
                   (name.startswith(("dist/portable-gcc-compatible/", "dist/karamel/")) and
                    name.endswith((".c", ".h"))))
        if not (stage or compare):
            continue
        if stage:
            with archive.extractfile(member) as stream, target.open("xb") as out:
                shutil.copyfileobj(stream, out)
            target.chmod(0o755 if member.mode & 0o111 else 0o644)
        if compare:
            digest = hashlib.sha256()
            with archive.extractfile(member) as stream:
                for chunk in iter(lambda: stream.read(65536), b""):
                    digest.update(chunk)
            files[name] = digest.hexdigest()
    return files


def reference(source, prepare=None):
    data = source.read_bytes()
    if hashlib.sha256(data).hexdigest() != build["HACL_SHA256"]:
        raise ValueError("Wrong HACL* source archive digest")
    if prepare is not None:
        prepare.mkdir(mode=0o700)
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
        return inventory(archive, PREFIX, prepare)


def compare_dist(expected, candidate):
    # Never extract files from a candidate build product.
    with tarfile.open(candidate, "r:gz") as archive:
        actual = inventory(archive)
    if not expected or expected != actual:
        differences = []
        for name in sorted(expected.keys() | actual.keys()):
            if expected.get(name) != actual.get(name):
                reason = "extra" if name not in expected else "missing" if name not in actual else "changed"
                differences.append(f"{reason} {name!r}")
        raise ValueError("HACL* distribution mismatch\n" + "\n".join(differences))


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--prepare", type=Path, metavar="NEW_DIR")
    action.add_argument("--compare", type=Path, metavar="DIST_TAR_GZ")
    args = parser.parse_args()
    try:
        expected = reference(build["hacl_archive"](False), args.prepare)
        if args.compare:
            compare_dist(expected, args.compare)
            print(f"Matched {len(expected)} portable C, header and license files at {build['HACL']}.")
        else:
            print(f"Prepared HACL* {build['HACL']} without generated dist files.")
    except (OSError, ValueError, EOFError, tarfile.TarError) as error:
        raise SystemExit(str(error)) from error


if __name__ == "__main__":
    main()
