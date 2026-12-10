"""Create or independently reconstruct an unsigned change review request."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

MAX_DETAILS = 64 * 1024
MAX_REQUEST = 8 * 1024 * 1024


def _canonical(value):
    return (json.dumps(value, sort_keys=True, separators=(",", ":")) + "\n").encode("ascii")


def _read(path, limit):
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"expected a regular file: {path}")
    with path.open("rb") as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise ValueError(f"file exceeds {limit} bytes: {path}")
    return data


def _unique(pairs):
    fields = dict(pairs)
    if len(fields) != len(pairs):
        raise ValueError("duplicate change detail")
    return fields


def _details(path):
    details = json.loads(_read(path, MAX_DETAILS).decode("utf-8"), object_pairs_hook=_unique)
    single = {"rationale", "risk", "compatibility", "recovery"}
    lists = {"requirements", "tests"}
    if not isinstance(details, dict) or set(details) != single | lists:
        raise ValueError("expected rationale, requirements, risk, compatibility, tests and recovery")
    for key, value in details.items():
        items = value if key in lists else [value]
        if (not isinstance(items, list) or not items or
                any(not isinstance(v, str) or not v.strip() or "\0" in v for v in items)):
            raise ValueError(f"invalid or empty change detail: {key}")
        for item in items:
            item.encode("utf-8")  # Reject JSON escapes for unpaired surrogates.
    return details


def _git(*args):
    with subprocess.Popen(["git", "--no-replace-objects", *args], stdout=subprocess.PIPE) as proc:
        output = proc.stdout.read(MAX_REQUEST + 1)
        if len(output) > MAX_REQUEST:
            proc.kill()
            raise ValueError("Git output exceeds the change review limit")
        if proc.wait():
            raise ValueError(f"Git {args[0]} failed")
    return output


def _revision(oid):
    if not re.fullmatch(r"(?:[0-9a-f]{40}|[0-9a-f]{64})", oid):
        raise ValueError("expected a full lowercase Git commit ID")
    if _git("rev-parse", "--verify", oid + "^{commit}").strip().decode() != oid:
        raise ValueError("expected an exact commit ID")
    return {"commit": oid, "tree": _git("rev-parse", "--verify", oid + "^{tree}").strip().decode()}


def _areas(path):
    # Routing hints only. A path cannot determine the required approvals.
    name = path.rsplit("/", 1)[-1]
    areas = []
    if path.startswith(("SafeVote/", "docs/spec/", "remote/format2/", "engine/")):
        areas.append("protocol")
    if path.startswith(("SafeVote/Format2/", "SafeVote/Sig", "SafeVote/Profile/",
                        "SafeVote/Box/", "remote/format2/", "engine/")):
        areas.append("cryptography")
    if path.startswith(("SafeVote/Format2/", "SafeVote/Core.lean", "SafeVote/Reconcile", "docs/spec/")):
        areas.append("election-rules")
    if path.startswith(("ui/", "remote/organizer/")):
        areas.append("interfaces")
    if name.endswith(".lean"):
        areas.append("proofs")
    if name in ("package.json", "package-lock.json", "lake-manifest.json", "lean-toolchain") or \
            path.startswith("third_party/"):
        areas.append("dependencies")
    if path.startswith(("scripts/", ".github/", "wasm/")) or name in ("Makefile", "lakefile.toml"):
        areas.append("build")
    if path.startswith("deploy/") or name.endswith((".sql", ".toml", ".yml", ".yaml", ".json")):
        areas.append("deployment-config")
    if path.startswith(("tests/", "specs/")):
        areas.append("tests")
    if path.startswith("docs/") or name.endswith(".md"):
        areas.append("documentation")
    return areas or ["other"]


def _side(mode, oid):
    return None if mode == "000000" else {"mode": mode, "oid": oid}


def _changes(base, candidate):
    # Compare trees directly. Ignore rename heuristics, external diff drivers,
    # text conversions and local path ordering. Keep every deleted path.
    raw = _git("diff-tree", "-r", "--raw", "-z", "--no-color", "--no-renames", "--no-abbrev",
               "--no-ext-diff", "--no-textconv", "--no-relative", "--ignore-submodules=none",
               base["tree"], candidate["tree"], "--")
    if raw.count(b"\0") > 20000:
        raise ValueError("more than 10000 changed paths")
    fields = raw.split(b"\0")
    if not raw or fields.pop() or len(fields) % 2:
        raise ValueError("empty or malformed tree diff")
    changes = []
    for i in range(0, len(fields), 2):
        before, after, old, new, status = fields[i].decode("ascii").split()
        path = fields[i + 1].decode("utf-8")
        if not before.startswith(":") or status not in ("A", "D", "M", "T") or not path:
            raise ValueError("unexpected Git diff entry")
        changes.append(dict(path=path, status=status, areas=_areas(path),
                            before=_side(before[1:], old), after=_side(after, new)))
    return sorted(changes, key=lambda row: row["path"])


def request(base, candidate, details):
    """Read only the named commit objects and supplied review details."""
    base, candidate = _revision(base), _revision(candidate)
    changes = _changes(base, candidate)
    data = _canonical(dict(version=1, base=base, candidate=candidate, changes=changes,
                           diff_sha256=hashlib.sha256(_canonical(changes)).hexdigest(),
                           details=_details(details)))
    if len(data) > MAX_REQUEST:
        raise ValueError("change request exceeds size limit")
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("create", "check"))
    parser.add_argument("base", help="full base commit ID")
    parser.add_argument("candidate", help="full candidate commit ID")
    parser.add_argument("details", type=Path, help="review details JSON")
    parser.add_argument("record", type=Path, help="change request JSON")
    args = parser.parse_args()
    try:
        data = request(args.base, args.candidate, args.details)
        if args.command == "create":
            if _git("rev-parse", "HEAD").strip().decode() != args.candidate:
                raise ValueError("candidate must be the checked-out HEAD")
            if _git("status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=none"):
                raise ValueError("candidate checkout is dirty")
            root = Path(_git("rev-parse", "--show-toplevel").decode().removesuffix("\n"))
            parent = args.record.parent.resolve(strict=True)
            if any(folder.samefile(root) for folder in (parent, *parent.parents)):
                raise ValueError("write the request outside the checkout")
            with args.record.open("xb") as stream:
                stream.write(data)
        elif _read(args.record, MAX_REQUEST) != data:
            raise ValueError("stale or mismatched change request")
        print(hashlib.sha256(data).hexdigest())
    except (ValueError, OSError, RecursionError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
