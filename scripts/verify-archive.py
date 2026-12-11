#!/usr/bin/env python3
"""Verify worktree bytes against the research manifest and pinned source trees."""
import hashlib
import json
import os
import stat
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REFS = ROOT / "references"
HELIOS_TREE = "dd76ab79f6d8f41d77daf815053559b66c2ef25d"
# The nine modules and MIT notice as built, including the local round_abs proof.
# See third_party/README.md for the separate upstream pins and comparison.
SHA256_SOURCE_TREE = "f3a8fc6e8b2c1be5892e3285a6e572321831657b"
FAST_SHA256 = "d2ba49179473880661185737c0d1d29a2a586b8bd86385e2701f3deafefb4efb"
LICENSE_SHA256 = "c51d370d20b9c1b2906d5583a1e9c519eaaf5d2033010eecfc7788e399d8eecf"


def git_object(kind, content):
    header = kind + b" " + str(len(content)).encode() + b"\0"
    return hashlib.sha1(header + content).digest()


def git_tree(directory):
    entries = []
    for path in directory.iterdir():
        mode = path.lstat().st_mode
        name = os.fsencode(path.name)
        sort_key = name
        if stat.S_ISDIR(mode):
            sort_key += b"/"
            git_mode, digest = b"40000", git_tree(path)
        elif stat.S_ISLNK(mode):
            git_mode, digest = b"120000", git_object(b"blob", os.fsencode(os.readlink(path)))
        elif stat.S_ISREG(mode):
            git_mode = b"100755" if mode & stat.S_IXUSR else b"100644"
            digest = git_object(b"blob", path.read_bytes())
        else:
            raise SystemExit(f"Unexpected file type in upstream tree: {path}")
        entries.append((sort_key, git_mode + b" " + name + b"\0" + digest))
    return git_object(b"tree", b"".join(entry for _, entry in sorted(entries)))


def main():
    if git_tree(ROOT / "third_party/helios-server").hex() != HELIOS_TREE:
        raise SystemExit("Helios files or modes differ from the pinned Git tree")
    vendor = ROOT / "third_party/lean4-hash"
    if git_tree(vendor).hex() != SHA256_SOURCE_TREE:
        raise SystemExit("SHA-256 sources or license differ from the pinned subset")
    if hashlib.sha256((vendor / "Hash/Sha256/Fast.lean").read_bytes()).hexdigest() != FAST_SHA256:
        raise SystemExit("Fast.lean differs from the pinned local proof revision")
    if hashlib.sha256((vendor / "LICENSE").read_bytes()).hexdigest() != LICENSE_SHA256:
        raise SystemExit("lean4-hash MIT notice differs from the pinned upstream license")
    sources = json.loads((REFS / "sources.json").read_bytes())
    catalog = {entry["path"] for entry in sources}
    actual = {str(p.relative_to(REFS)) for p in REFS.glob("*/*") if p.is_file()}
    if catalog != actual or len(catalog) != len(sources):
        raise SystemExit(f"Research inventory mismatch: {sorted(actual ^ catalog)}")
    for entry in sources:
        data = (REFS / entry["path"]).read_bytes()
        if hashlib.sha256(data).hexdigest() != entry["sha256"]:
            raise SystemExit(f"Checksum mismatch: {entry['path']}")
    print(f"Verified the Helios tree, SHA-256 source subset, local proof split and {len(sources)} reference files.")


if __name__ == "__main__":
    main()
