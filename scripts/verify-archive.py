#!/usr/bin/env python3
"""Verify actual worktree bytes against the research manifest and upstream Git tree."""
import hashlib
import json
import os
import stat
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REFS = ROOT / "references"
HELIOS_TREE = "dd76ab79f6d8f41d77daf815053559b66c2ef25d"
# Tree of the nine SHA-256 modules and LICENSE selected from the pinned revision.
SHA256_SOURCE_TREE = "8dd5ee56aef3f5084bcf3dc3a6ca19c4abfa6098"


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
    if git_tree(ROOT / "third_party/lean4-hash").hex() != SHA256_SOURCE_TREE:
        raise SystemExit("SHA-256 sources or license differ from the pinned subset")
    sources = json.loads((REFS / "sources.json").read_bytes())
    catalog = {entry["path"] for entry in sources}
    actual = {str(p.relative_to(REFS)) for p in REFS.glob("*/*") if p.is_file()}
    if catalog != actual or len(catalog) != len(sources):
        raise SystemExit(f"Research inventory mismatch: {sorted(actual ^ catalog)}")
    for entry in sources:
        data = (REFS / entry["path"]).read_bytes()
        if hashlib.sha256(data).hexdigest() != entry["sha256"]:
            raise SystemExit(f"Checksum mismatch: {entry['path']}")
    print(f"Verified the Helios tree, SHA-256 source subset and {len(sources)} reference files.")


if __name__ == "__main__":
    main()
