"""Retain the exact GitHub Actions trees referenced by the candidate workflows."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

import kit_action_archive
import kit_action_entries
import kit_action_tree
import kit_action_workflows
from kit_inventory import _regular
from kit_source import _object_id


def _unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate CI action pin")
    return result


def _plan(source):
    calls = kit_action_workflows.references(source)
    with _regular(source / "scripts/kit_actions.json") as stream:
        pins = json.load(stream, object_pairs_hook=_unique)
    if not isinstance(pins, dict) or not pins:
        raise ValueError("Expected a nonempty CI action inventory")
    for repo, pin in pins.items():
        if (not re.fullmatch("[a-z0-9][a-z0-9-]*", repo) or not isinstance(pin, dict)
                or set(pin) != {"revision", "sha256", "tree", "signedCommit"}
                or not all(isinstance(x, str) for x in pin.values())
                or not re.fullmatch("[0-9a-f]{64}", pin["sha256"])
                or not re.fullmatch("[0-9a-f]{40}", pin["tree"])):
            raise ValueError("Invalid CI action source pin")
        # Preserve the upstream signature in the exact pinned Git commit.
        # Signer trust is established during review, before kit approval.
        raw = pin["signedCommit"].encode()
        header = raw.partition(b"\n\n")[0]
        if (_object_id("sha1", b"commit", raw).hex() != pin["revision"]
                or not header.startswith(b"tree " + pin["tree"].encode() + b"\n")
                or b"\ngpgsig -----BEGIN PGP SIGNATURE-----\n" not in header
                or b"\n -----END PGP SIGNATURE-----" not in header):
            raise ValueError(f"CI action signed commit mismatch for {repo}")
    used = set()
    for action, revision in calls.items():
        owner, repo, *_ = action.split("/")
        if owner != "actions" or repo not in pins or revision != pins[repo]["revision"]:
            raise ValueError(f"Unpinned CI action: {action}")
        used.add(repo)
    if used != set(pins):
        raise ValueError("Unused CI action source pin")
    return pins, calls


def _filename(repo, pin):
    return f"{repo}-{pin['revision']}.tar.gz"


def _url(repo, pin):
    return f"https://codeload.github.com/actions/{repo}/tar.gz/{pin['revision']}"


def _exact(directory, names):
    if (directory.is_symlink() or not directory.is_dir()
            or {child.name for child in directory.iterdir()} != set(names)):
        raise ValueError(f"Unexpected CI action contents in {directory}")


def _index(pins, calls, dest):
    _exact(dest, {"actions"})
    _exact(dest / "actions", pins)
    for repo, pin in pins.items():
        folder = dest / "actions" / repo
        _exact(folder, {pin["revision"]})
        if kit_action_tree.tree_id(folder / pin["revision"]) != pin["tree"]:
            raise ValueError(f"CI action Git tree mismatch for {repo}")
    actions = {}
    for action, revision in calls.items():
        _, repo, *path = action.split("/")
        pin = pins[repo]
        metadata = kit_action_entries.entries(dest / "actions" / repo / revision, "/".join(path))
        actions[action] = dict(repository="actions/" + repo, revision=revision, tree=pin["tree"],
                               url=_url(repo, pin), sha256=pin["sha256"], metadata=metadata)
    return (json.dumps(dict(version=1, actions=actions), sort_keys=True, indent=2) + "\n").encode()


def _restore(pins, calls, directory, dest):
    for repo, pin in pins.items():
        folder = dest / "actions" / repo
        folder.mkdir(parents=True)
        kit_action_archive.restore(directory / _filename(repo, pin), folder / pin["revision"],
                                   repo, pin["revision"], pin["sha256"])
    return _index(pins, calls, dest)


def _compare(directory, pins, encoded):
    names = {_filename(repo, pin) for repo, pin in pins.items()}
    _exact(directory, names | {"index.json"})
    with _regular(directory / "index.json") as stream:
        if stream.read(len(encoded) + 1) != encoded:
            raise ValueError("CI action dependency index mismatch")


def acquire(source: Path, kit: Path):
    pins, calls = _plan(source)
    supplied = os.environ.get("SAFEVOTE_KIT_ACTIONS")
    if supplied is not None and (not supplied or not Path(supplied).is_dir() or Path(supplied).is_symlink()):
        raise ValueError("Expected a regular SAFEVOTE_KIT_ACTIONS directory")
    target = kit / "ci-actions"
    if os.path.lexists(target):
        raise ValueError("Expected a new CI action directory")
    with tempfile.TemporaryDirectory(dir=kit) as tmp:
        staged = Path(tmp) / "ci-actions"
        staged.mkdir()
        _collect(pins, calls, supplied, staged)
        staged.rename(target)


def _collect(pins, calls, supplied, directory):
    for repo, pin in pins.items():
        archive = directory / _filename(repo, pin)
        if supplied is None:
            subprocess.run(["curl", "--disable", "--fail", "--silent", "--show-error",
                            "--proto", "=https", "--retry", "3", "--connect-timeout", "20",
                            "--max-filesize", str(kit_action_archive.MAX_COMPRESSED),
                            "--output", str(archive), _url(repo, pin)], check=True)
        else:
            with _regular(Path(supplied) / archive.name) as stream:
                data = stream.read(kit_action_archive.MAX_COMPRESSED + 1)
            if hashlib.sha256(data).hexdigest() != pin["sha256"]:
                raise ValueError(f"CI action archive mismatch for {repo}")
            archive.write_bytes(data)
    with tempfile.TemporaryDirectory() as temp:
        encoded = _restore(pins, calls, directory, Path(temp))
    (directory / "index.json").write_bytes(encoded)


def prepare(source: Path, kit: Path, dest: Path) -> Path:
    """Publish a new directory only after checking every archive, tree and entrypoint."""
    pins, calls = _plan(source)
    directory = kit / "ci-actions"
    if os.path.lexists(dest) or directory.is_symlink() or not directory.is_dir():
        raise ValueError("Expected retained CI actions and a new destination")
    with tempfile.TemporaryDirectory(dir=dest.parent) as temp:
        stage = Path(temp)
        encoded = _restore(pins, calls, directory, stage)
        _compare(directory, pins, encoded)
        dest.mkdir(mode=0o700)
        (stage / "actions").rename(dest / "actions")
    return dest


def verify_tree(source: Path, kit: Path, dest: Path):
    pins, calls = _plan(source)
    _compare(kit / "ci-actions", pins, _index(pins, calls, dest))


def verify(source: Path, kit: Path):
    with tempfile.TemporaryDirectory() as temp:
        prepare(source, kit, Path(temp) / "restored")
