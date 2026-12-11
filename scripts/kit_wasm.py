"""Collect and replay the Wasm compiler inputs without copying Git configuration."""

import ast
import hashlib
import json
import os
from pathlib import Path
import platform
import posixpath
import re
import shutil
import subprocess
import tempfile


_ARCHIVES = (
    ("sdk", "WASI SDK", "WASI_SDK_ARCHIVE"),
    ("sysroot", "WASI sysroot", "WASI_SYSROOT_ARCHIVE"),
    ("hacl", "HACL*", "HACL"),
)


def _pins(root: Path) -> dict:
    # Read the same source pins as the build without running the build script.
    tree = ast.parse((root / "wasm/build.py").read_text())
    pins = {node.targets[0].id: ast.literal_eval(node.value) for node in tree.body
            if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name)
            and node.targets[0].id in ("LEAN", "VIR", "SDK_DIGESTS", "SYSROOT",
                                       "SYSROOT_SHA256", "HACL", "HACL_SHA256")}
    arch = {"aarch64": "arm64"}.get(platform.machine(), platform.machine())
    system = {"Darwin": "macos", "Linux": "linux"}.get(platform.system())
    target = f"{arch}-{system}"
    digest = pins["SDK_DIGESTS"].get(target)
    if not digest or not re.fullmatch("[0-9a-f]{64}", digest):
        raise ValueError(f"No pinned WASI SDK for {target}")
    archive = f"wasi-sdk-33.0-{target}.tar.gz"
    if pins.get("SYSROOT") != "wasi-sysroot-33.0+m":
        raise ValueError("Unexpected WASI sysroot version")
    sysroot = pins["SYSROOT"] + ".tar.gz"
    sysroot_sha = pins.get("SYSROOT_SHA256")
    if not isinstance(sysroot_sha, str) or not re.fullmatch("[0-9a-f]{64}", sysroot_sha):
        raise ValueError("Invalid WASI sysroot SHA-256 pin")
    sources = {}
    for name, key in (("lean4", "LEAN"), ("lean-vir", "VIR")):
        commit = pins[key]
        if not re.fullmatch("[0-9a-f]{40}", commit):
            raise ValueError(f"Invalid {name} revision")
        sources[name] = {"commit": commit, "pack": f"{name}.pack",
                         "url": f"https://github.com/leanprover/{name}.git"}
    revision, sha = pins.get("HACL"), pins.get("HACL_SHA256")
    if not isinstance(revision, str) or not re.fullmatch("[0-9a-f]{40}", revision):
        raise ValueError("Invalid HACL* revision")
    if not isinstance(sha, str) or not re.fullmatch("[0-9a-f]{64}", sha):
        raise ValueError("Invalid HACL* SHA-256 pin")
    url = "https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-33/"
    return {
        "sources": sources,
        "sdk": {"archive": archive, "sha256": digest, "url": url + archive},
        "sysroot": {"archive": sysroot, "sha256": sysroot_sha,
                    "url": url + sysroot.replace("+", "%2B")},
        "hacl": {"archive": f"hacl-{revision}.tar.gz", "commit": revision, "sha256": sha,
                 "url": f"https://codeload.github.com/hacl-star/hacl-star/tar.gz/{revision}"},
    }


def _inventory(pins: dict) -> bytes:
    return (json.dumps(pins, sort_keys=True, indent=2) + "\n").encode()


def _git(repo, *args, objects=None, network=False, **kwargs):
    # Ignore inherited alternates, replacement refs, templates, helpers and hooks.
    env = {"PATH": os.environ["PATH"], "LC_ALL": "C", "GIT_CONFIG_NOSYSTEM": "1",
           "GIT_CONFIG_GLOBAL": os.devnull, "GIT_NO_REPLACE_OBJECTS": "1",
           "GIT_ALLOW_PROTOCOL": "https" if network else "", "GIT_TERMINAL_PROMPT": "0",
           "GIT_OPTIONAL_LOCKS": "0"}
    if objects:
        env["GIT_OBJECT_DIRECTORY"] = str(objects)
    kwargs.setdefault("stdout", subprocess.PIPE)
    try:
        return subprocess.run(["git", "-c", "core.hooksPath=/dev/null",
                               "-c", "core.fsmonitor=false", *args],
                              cwd=repo, env=env, check=True, **kwargs).stdout
    except subprocess.CalledProcessError as error:
        if args[0] == "grep" and error.returncode == 1:
            return b""
        raise ValueError(f"Cannot {args[0]} Git source in {repo}") from error


def _init(repo):
    repo.mkdir()
    _git(repo, "init", "--quiet", "--template=")


def collect_git(info, pack, source):
    commit = info["commit"]
    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp) / "repo"
        _init(repo)
        objects = None
        if source is not None:
            source = Path(source).resolve()
            if _git(source, "rev-parse", "--verify", "HEAD").strip().decode() != commit:
                raise ValueError(f"Wrong revision in {source}")
            _git(source, "diff-index", "--cached", "--quiet", commit, "--")
            common = _git(source, "rev-parse", "--git-common-dir").strip()
            objects = (source / os.fsdecode(common) / "objects").resolve()
            # Compare against the pinned tree with a fresh index. Never use
            # source-local filters, sparse checkout exclusions or assume-unchanged.
            _git(repo, "read-tree", commit, objects=objects)
            (repo / ".git/HEAD").write_text(commit + "\n")
            if _git(repo, f"--work-tree={source}", "status", "--porcelain",
                    objects=objects):
                raise ValueError(f"Dirty checkout in {source}")
        else:
            _git(repo, "fetch", "--quiet", "--no-tags", "--depth=1", info["url"],
                 commit, network=True)
        # Only this commit and its complete tree. No parent history or thin
        # deltas whose base objects would be required on the offline host.
        (repo / ".git/shallow").write_text(commit + "\n")
        with pack.open("xb") as stream:
            _git(repo, "pack-objects", "--stdout", "--revs", "--quiet", objects=objects,
                 input=(commit + "\n").encode(), stdout=stream)


def checkout_git(base, info, repo, *, directory_link=None):
    _init(repo)
    commit = info["commit"]
    with (base / info["pack"]).open("rb") as stream:
        result = _git(repo, "index-pack", "--stdin", stdin=stream)
        if not re.fullmatch(rb"pack\t[0-9a-f]{40}\n", result):
            raise ValueError("Unexpected trailing Git pack data")
    (repo / ".git/shallow").write_text(commit + "\n")
    _git(repo, "checkout", "--quiet", "--detach", commit)
    if (_git(repo, "rev-parse", "HEAD").strip().decode() != commit or
            _git(repo, "fsck", "--full", "--strict", "--unreachable", "--no-reflogs") or
            _git(repo, "status", "--porcelain")):
        raise ValueError(f"Incomplete or dirty Git source: {repo}")
    entries = _git(repo, "ls-files", "-s", "-z").split(b"\0")[:-1]
    modes = {os.fsdecode(entry.split(b"\t", 1)[1]): entry[:6] for entry in entries}
    for name, mode in modes.items():
        if mode == b"160000":
            raise ValueError(f"External submodule in Git source: {name}")
        if mode == b"120000":
            link = os.readlink(repo / name)
            target = posixpath.normpath(posixpath.join(posixpath.dirname(name), link))
            if (directory_link == (name, link) and
                    any(path.startswith(target + "/") for path in modes)):
                continue
            if modes.get(target) not in (b"100644", b"100755"):
                raise ValueError(f"External symlink in Git source: {name}")
    if _git(repo, "grep", "--cached", "-Il", "^version https://git-lfs[.]github[.]com/spec/v1$"):
        raise ValueError("External Git LFS pointer in Git source")


def _archive(base, info, name):
    archive = base / info["archive"]
    digest = hashlib.sha256()
    with archive.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1048576), b""):
            digest.update(chunk)
    if digest.hexdigest() != info["sha256"]:
        raise ValueError(f"{name} archive failed SHA-256 verification")
    return archive


def acquire(root: Path, kit: Path) -> None:
    pins = _pins(root)
    base = kit / "wasm"
    base.mkdir()
    for name, variable in (("lean4", "LEAN4_SRC"), ("lean-vir", "LEAN_VIR_SRC")):
        info = pins["sources"][name]
        collect_git(info, base / info["pack"], os.environ.get(variable))
    for key, name, variable in _ARCHIVES:
        info = pins[key]
        archive = base / info["archive"]
        if variable in os.environ:
            shutil.copyfile(os.environ[variable], archive)
        else:
            subprocess.run(["curl", "--disable", "--fail", "--location", "--proto", "=https",
                            "-o", archive, info["url"]], check=True)
        _archive(base, info, name)
    (base / "inventory.json").write_bytes(_inventory(pins))


def _restore(root, kit, work):
    base = kit / "wasm"
    pins = _pins(root)
    names = {"inventory.json"} | {pins[key]["archive"] for key, _, _ in _ARCHIVES}
    names.update(info["pack"] for info in pins["sources"].values())
    if (base.is_symlink() or {p.name for p in base.iterdir()} != names or
            any(p.is_symlink() or not p.is_file() for p in base.iterdir()) or
            (base / "inventory.json").read_bytes() != _inventory(pins)):
        raise ValueError("Unexpected Wasm inventory")
    archives = {key: _archive(base, pins[key], name) for key, name, _ in _ARCHIVES}
    for name, info in pins["sources"].items():
        checkout_git(base, info, work / name)
    return archives


def verify(root: Path, kit: Path) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        _restore(root, kit, Path(tmp))


def prepare(root: Path, kit: Path, work: Path) -> dict[str, str]:
    work = work.resolve() / "wasm"
    work.mkdir()
    archives = _restore(root, kit, work)
    archive = archives["sdk"]
    # Only extract after matching the host archive's independently pinned digest.
    subprocess.run(["tar", "-xzf", archive, "-C", work], check=True)
    sdk = work / archive.name.removesuffix(".tar.gz")
    version = (sdk / "VERSION").read_text().splitlines()
    if not version or version[0].split("+")[0] != "33.0" or not {
        "wasi-libc: 161b3195fc25", "llvm: 4434dabb6991"
    }.issubset(version):
        raise ValueError("Unexpected WASI SDK version")
    return {"LEAN4_SRC": str(work / "lean4"), "LEAN_VIR_SRC": str(work / "lean-vir"),
            "WASI_SDK_PATH": str(sdk), "HACL": str(archives["hacl"].resolve()),
            "WASI_SYSROOT_ARCHIVE": str(archives["sysroot"].resolve())}
