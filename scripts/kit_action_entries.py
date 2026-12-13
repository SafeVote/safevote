"""Inventory the Node entrypoints declared by the release's restored GitHub actions."""
import json
from pathlib import Path
import posixpath
import re
import stat

from kit_manifest import hash_file


def _runs(text):
    # Read the block-mapping and scalar forms used by the pinned manifests.
    # Reject unfamiliar syntax at either mapping level instead of guessing
    # how GitHub will dispatch it. Hash the original bytes, including CRLF.
    section = None
    sections = set()
    fields = {}
    for line in text.splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        if not line.startswith(" "):
            match = re.fullmatch(r"([A-Za-z][A-Za-z0-9_-]*):(?: +(.*))?", line)
            if (not match or match[1] in sections or
                    match[1] not in ("name", "description", "author", "inputs", "outputs", "runs", "branding")):
                raise ValueError("Unsupported or duplicate action metadata key")
            section = match[1]
            sections.add(section)
            if section == "runs" and match[2] and not match[2].startswith("#"):
                raise ValueError("Expected a runs block mapping")
        elif section == "runs":
            match = re.fullmatch(r"  (using|main|pre|post|pre-if|post-if): +(.+?) *", line)
            if not match or match[1] in fields:
                raise ValueError("Unsupported or duplicate runs key")
            key, raw = match.groups()
            # Values in this profile contain no spaces or quote escapes.
            literal = re.fullmatch(r"""(['"]?)([A-Za-z0-9_./()-]+)\1(?: +#.*)?""", raw)
            if not literal:
                raise ValueError(f"Unsupported runs.{key} value")
            fields[key] = literal[2]
    if fields.get("using") != "node24" or "main" not in fields:
        raise ValueError("Expected a node24 action with a main entrypoint")
    return fields


def _file(tree, relative):
    path = tree
    for component in Path(relative).parts:
        path = path / component
        if path.is_symlink():
            raise ValueError(f"Symlink in action file path: {relative}")
    if not stat.S_ISREG(path.lstat().st_mode):
        raise ValueError(f"Expected regular action file: {relative}")
    return path


def entries(tree: Path, subpath: str) -> dict:
    """Return the declared runtime, version and SHA-256 of each retained input.

    Paths in the returned records are relative to the upstream repository root.
    """
    if subpath not in ("", "restore", "save"):
        raise ValueError("Unknown action subpath")
    if not stat.S_ISDIR(tree.lstat().st_mode):
        raise ValueError("Expected a restored action directory")

    def record(relative):
        return {"path": relative, "sha256": hash_file(_file(tree, relative))}

    manifest = posixpath.join(subpath, "action.yml")
    runs = _runs(_file(tree, manifest).read_text(encoding="utf-8"))
    scripts = {}
    for key in ("main", "pre", "post"):
        if key in runs:
            name = runs[key]
            relative = posixpath.normpath(posixpath.join(subpath, name))
            if (name.startswith("/") or relative.startswith("../") or
                    not relative.endswith((".js", ".cjs", ".mjs"))):
                raise ValueError(f"Expected repository-local JavaScript in runs.{key}")
            scripts[key] = record(relative)
    package = json.loads(_file(tree, "package.json").read_text(encoding="utf-8"))
    version = package.get("version") if isinstance(package, dict) else None
    if not isinstance(version, str) or not version.strip():
        raise ValueError("Missing action package version")
    lock_name = "package-lock.json"
    lock = tree / lock_name
    return {"runtime": runs["using"], "version": version, "manifest": record(manifest),
            "entrypoints": scripts, "license": record("LICENSE"), "package": record("package.json"),
            "lock": record(lock_name) if lock.exists() or lock.is_symlink() else None}
