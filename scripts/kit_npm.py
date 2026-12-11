"""Collect the seven locked npm trees and seed a clean, offline npm cache."""

import base64
import gzip
import hashlib
import io
import json
import os
import re
import subprocess
import tarfile
import zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import NamedTuple, Optional

TREES = (".", "deploy", "remote/federation", "remote/organizer", "specs", "tests", "ui/storybook")
DIRECT_VERSION = re.compile(r"[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?(?:\+[a-zA-Z0-9.-]+)?")
PACKAGE_NAME = re.compile(r"(?:@[\w.-]+/)?[\w.-]+", re.ASCII)
TARBALL = re.compile(r"https://registry\.npmjs\.org/(?:@[\w.-]+/)?[\w.-]+/-/[\w.+-]+\.tgz", re.ASCII)


def _check_projects(root: Path) -> None:
    # The kit runs on extracted sources without a Git index. Prune generated
    # directories when checking a developer tree as well.
    generated = {".lake", "build", "rehearsal", "organizer-data", ".claude/worktrees",
                 "specs/_apalache-out", "ui/kotlin/.gradle", "ui/kotlin/.kotlin", "ui/kotlin/build"}
    names = {"package.json", "package-lock.json"}
    expected = {Path(tree) / name for tree in TREES for name in names}
    actual = set()

    def fail(error):
        raise error

    for directory, dirs, files in os.walk(root, onerror=fail):
        here = Path(directory).relative_to(root)
        dirs[:] = [d for d in dirs if d not in (".git", "node_modules", "__pycache__")
                   and (here / d).as_posix() not in generated]
        for name in files:
            # npm gives shrinkwrap precedence over package-lock.json.
            if name in names or name == "npm-shrinkwrap.json":
                path = here / name
                if (root / path).is_symlink() or not (root / path).is_file():
                    raise ValueError(f"Expected regular npm project file: {path}")
                actual.add(path)
    if actual != expected:
        changed = sorted(str(path) for path in actual ^ expected)
        raise ValueError(f"Unexpected npm project files or missing pins: {changed}")


def _project_json(data: bytes, path: Path) -> dict:
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError(f"duplicate key {key!r}")
            result[key] = value
        return result

    try:
        record = json.loads(data.decode("utf-8"), object_pairs_hook=unique)
    except (ValueError, RecursionError) as exc:
        raise ValueError(f"Invalid npm JSON in {path}: {exc}") from exc
    if not isinstance(record, dict):
        raise ValueError(f"Expected npm project object in {path}")
    return record


def _locked_packages(root: Path, tree: str, lock: bytes) -> dict:
    manifest = Path(tree) / "package.json"
    project = _project_json((root / manifest).read_bytes(), manifest)
    data = _project_json(lock, Path(tree) / "package-lock.json")
    packages = data.get("packages")
    if data.get("lockfileVersion") != 3 or not isinstance(packages, dict):
        raise ValueError(f"Expected npm lockfile v3 in {tree}")
    declared = packages.get("")
    if not isinstance(declared, dict):
        raise ValueError(f"Missing npm lockfile root in {tree}")

    # SafeVote pins direct packages exactly. Compare the declarations as
    # well as their resolutions, leaving transitive range solving to npm ci.
    for group in ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies"):
        deps = project.get(group, {})
        locked = declared.get(group, {})
        if not isinstance(deps, dict) or not isinstance(locked, dict):
            raise ValueError(f"Invalid npm {group} in {manifest} or its lockfile")
        for name in sorted(deps.keys() | locked.keys()):
            if name not in deps or name not in locked or deps[name] != locked[name]:
                raise ValueError(f"npm {group} mismatch for {name!r} between {manifest} and its lockfile")
            version = deps[name]
            entry = packages.get("node_modules/" + name)
            if (not PACKAGE_NAME.fullmatch(name)
                    or not isinstance(version, str) or not DIRECT_VERSION.fullmatch(version)
                    or not isinstance(entry, dict) or entry.get("name", name) != name
                    or entry.get("version") != version):
                raise ValueError(f"Expected exact npm resolution for {name!r} in {manifest} ({group})")
    if project.get("peerDependenciesMeta", {}) != declared.get("peerDependenciesMeta", {}):
        raise ValueError(f"npm peerDependenciesMeta mismatch for {manifest}")
    return packages


# Quint keys a Veil workspace on these three files in its published package.
VEIL_FILES = {"dist/src/lean/" + name for name in
              ("lean-toolchain", "lakefile.lean", "lake-manifest.json")}


def _veil_workspace(files: dict[str, bytes], version: str) -> dict:
    if files.keys() != VEIL_FILES:
        raise ValueError("Missing Veil workspace input")
    lean = files["dist/src/lean/lean-toolchain"].decode("ascii")
    if not re.fullmatch(r"leanprover/lean4:v[0-9]+[.][0-9]+[.][0-9]+\n", lean):
        raise ValueError("Expected exact Veil toolchain")
    manifest = "dist/src/lean/lake-manifest.json"
    packages = _project_json(files[manifest], Path(manifest)).get("packages")
    if not isinstance(packages, list):
        raise ValueError("Missing Veil workspace packages")
    sources = {}
    for package in packages:
        if not isinstance(package, dict) or package.get("type") != "git":
            raise ValueError("Expected Veil Git dependency")
        name, url, rev = (package.get(key) for key in ("name", "url", "rev"))
        if (not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9_-]+", name)
                or name in sources or not isinstance(url, str)
                or not re.fullmatch(r"https://github[.]com/[A-Za-z0-9_-]+/[A-Za-z0-9_.-]+", url)
                or not isinstance(rev, str) or not re.fullmatch("[0-9a-f]{40}", rev)):
            raise ValueError("Invalid or duplicate Veil dependency")
        sources[name] = {"url": url, "commit": rev}
    if "veil" not in sources:
        raise ValueError("Missing Veil dependency")
    return {"quint": version, "lean": lean.strip(), "sources": sources,
            "sha256": {name: hashlib.sha256(data).hexdigest() for name, data in files.items()}}


def _requirements(package: dict, label: str, *, root=False) -> list:
    groups = ["dependencies", "optionalDependencies", "peerDependencies"]
    if root:
        groups.append("devDependencies")
    meta = package.get("peerDependenciesMeta", {})
    optional = package.get("optionalDependencies", {})
    if not isinstance(optional, dict):
        raise ValueError(f"Invalid npm optionalDependencies for {label}")
    if not isinstance(meta, dict):
        raise ValueError(f"Invalid npm peerDependenciesMeta for {label}")
    result = []
    for group in groups:
        deps = package.get(group, {})
        if not isinstance(deps, dict):
            raise ValueError(f"Invalid npm {group} for {label}")
        for name, requested in sorted(deps.items()):
            if (not PACKAGE_NAME.fullmatch(name) or name.rsplit("/", 1)[-1] in (".", "..")
                    or not isinstance(requested, str) or not requested.strip()):
                raise ValueError(f"Invalid npm dependency in {label}: {name!r}")
            # npm gives optionalDependencies precedence over dependencies.
            if group == "dependencies" and name in optional:
                continue
            optional_peer = False
            if group == "peerDependencies":
                flags = meta.get(name, {})
                if not isinstance(flags, dict) or not isinstance(flags.get("optional", False), bool):
                    raise ValueError(f"Invalid npm peer metadata for {label}: {name}")
                optional_peer = flags.get("optional", False)
            result.append((group, name, requested, optional_peer))
    return result


def _links(packages: dict, tree: str, path: str, requirements: list) -> list:
    links = []
    for group, name, requested, optional_peer in requirements:
        # A peer must be available beside the consumer or at an ancestor.
        parent = path.rpartition("/node_modules/")[0] if group == "peerDependencies" else path
        while True:
            target = (parent + "/" if parent else "") + "node_modules/" + name
            if target in packages:
                break
            if not parent:
                if not optional_peer:
                    raise ValueError(f"Missing npm target for {tree}/{path}: {group} {name}")
                target = None
                break
            parent = parent.rpartition("/node_modules/")[0]
        edge = {"group": group, "name": name, "requested": requested, "target": target}
        if optional_peer:
            edge["optionalPeer"] = True
        links.append(edge)
    return links


class _Archive(NamedTuple):
    url: str
    # Paths within the npm archive after stripping its top-level directory.
    manifests: dict[str, tuple[str, str]]
    veil: Optional[dict] = None
    # Widget locks have their own verifier. The seven SafeVote trees supply both fields.
    metadata: Optional[dict] = None


def _inventory(root: Path) -> tuple[bytes, dict[str, _Archive]]:
    _check_projects(root)
    locks = {}
    roots = {}
    entries = []
    blobs = {}
    veil = None
    for tree in TREES:
        lock = (root / tree / "package-lock.json").read_bytes()
        packages = _locked_packages(root, tree, lock)
        locks[tree] = hashlib.sha256(lock).hexdigest()
        roots[tree] = _links(packages, tree, "", _requirements(packages[""], tree, root=True))
        for path, package in sorted(packages.items()):
            if not path:
                continue
            # Bundled dependencies have their own licenses, but ship inside
            # the nearest enclosing non-bundled package's authenticated bytes.
            license_name = package.get("license")
            if not isinstance(license_name, str) or not license_name.strip():
                raise ValueError(f"Missing npm lockfile license for {tree}/{path}")
            source = path
            while packages[source].get("inBundle"):
                source, sep, _ = source.rpartition("/node_modules/")
                if not sep or source not in packages:
                    raise ValueError(f"Missing bundle parent for {tree}/{path}")
            owner = packages[source]
            url = owner.get("resolved", "")
            integrity = owner.get("integrity", "")
            if not TARBALL.fullmatch(url) or not integrity.startswith("sha512-"):
                raise ValueError(f"Expected pinned npm registry tarball for {tree}/{source}")
            raw = base64.b64decode(integrity[7:], validate=True)
            if len(raw) != 64 or base64.b64encode(raw).decode() != integrity[7:]:
                raise ValueError(f"Invalid SHA-512 integrity for {tree}/{source}")
            digest = raw.hex()
            # Aliases install under a different path from the published name.
            name = package.get("name", path.split("node_modules/")[-1])
            version = package.get("version")
            if not isinstance(name, str) or not name or not isinstance(version, str) or not version:
                raise ValueError(f"Missing npm identity for {tree}/{path}")
            manifest = path.removeprefix(source + "/") + "/package.json" if path != source else "package.json"
            requirements = _requirements(package, f"{tree}/{path}")
            archive = blobs.setdefault(digest, _Archive(url, {}, metadata={}))
            if archive.manifests.setdefault(manifest, (name, version)) != (name, version):
                raise ValueError(f"Conflicting npm identities for {tree}/{path}")
            facts = (license_name, requirements)
            if archive.metadata.setdefault(manifest, facts) != facts:
                raise ValueError(f"Conflicting npm license or dependencies for {tree}/{path}")
            if tree == "specs" and path == "node_modules/@informalsystems/quint":
                pins = root / "scripts/kit_veil.json"
                if pins.is_symlink() or not pins.is_file():
                    raise ValueError("Expected regular scripts/kit_veil.json in the source. "
                                     "Check older kits with trusted tools from their original revision.")
                veil = _project_json(pins.read_bytes(), pins)
                blobs[digest] = archive._replace(veil=veil)
            entries.append({
                "tree": tree, "path": path,
                "name": name, "version": version, "license": license_name,
                "source": source, "resolved": url, "integrity": integrity,
                "blob": digest + ".tgz", "dependencies": _links(packages, tree, path, requirements),
            })
    inventory = {"lockSha256": locks, "roots": roots, "packages": entries}
    if veil is not None:
        inventory["veil"] = veil
    return (json.dumps(inventory, sort_keys=True, indent=2) + "\n").encode(), blobs


def _content(cache: Path, digest: str) -> Path:
    # npm's pacote reads locked tarballs directly by integrity from cacache.
    # No mutable index, registry metadata or user configuration is needed.
    return cache / "_cacache/content-v2/sha512" / digest[:2] / digest[2:4] / digest[4:]


def _check(data: bytes, digest: str, archive: _Archive) -> None:
    if hashlib.sha512(data).hexdigest() != digest:
        raise ValueError(f"npm SHA-512 mismatch for {archive.url}")
    # Bound decompression, including extended tar headers. Never extract to disk
    # or run package code. A digest alone cannot tell which package was pinned.
    limit = 64 * 1024 * 1024
    seen = set()
    workspace = {}
    inputs = VEIL_FILES if archive.veil is not None else set()
    try:
        with gzip.GzipFile(fileobj=io.BytesIO(data)) as compressed:
            raw = compressed.read(limit + 1)
        if len(raw) > limit:
            raise ValueError(f"Oversized npm archive for {archive.url}")
        with tarfile.open(fileobj=io.BytesIO(raw), mode="r:") as tar:
            for index, member in enumerate(tar):
                if index >= 8192:
                    raise ValueError(f"Too many npm archive entries for {archive.url}")
                # npm strips one component. Older archives use the package
                # name or a versioned directory instead of "package".
                _, _, path = member.name.partition("/")
                if "\\" in member.name or any(p in ("", ".", "..") for p in member.name.split("/")):
                    raise ValueError(f"Ambiguous npm archive path in {archive.url}")
                if path not in archive.manifests and path not in inputs:
                    continue
                if path in seen or not member.isfile() or not 0 < member.size <= 1024 * 1024:
                    raise ValueError(f"Invalid npm manifest {path} in {archive.url}")
                seen.add(path)
                with tar.extractfile(member) as stream:
                    content = stream.read()
                if path in inputs:
                    workspace[path] = content
                    continue
                package = _project_json(content, Path(path))
                if (package.get("name"), package.get("version")) != archive.manifests[path]:
                    raise ValueError(f"Wrong npm identity for {path} in {archive.url}")
                if archive.metadata is not None:
                    license_name, requirements = archive.metadata[path]
                    if package.get("license") != license_name:
                        raise ValueError(f"Wrong npm license for {path} in {archive.url}")
                    if _requirements(package, path) != requirements:
                        raise ValueError(f"Wrong npm dependency declarations for {path} in {archive.url}")
    except (tarfile.TarError, OSError, EOFError, zlib.error) as exc:
        raise ValueError(f"Invalid npm archive for {archive.url}") from exc
    if archive.veil is not None:
        if _veil_workspace(workspace, archive.manifests["package.json"][1]) != archive.veil:
            raise ValueError("Veil workspace differs from reviewed pins")
    if seen != archive.manifests.keys() | inputs:
        raise ValueError(f"Missing npm manifest in {archive.url}")


def acquire(root: Path, kit: Path) -> None:
    inventory, blobs = _inventory(root)
    target = kit / "npm"
    target.mkdir(parents=True)
    cache = Path(os.environ.get("npm_config_cache") or os.environ.get("NPM_CONFIG_CACHE")
                 or Path.home() / ".npm")

    def collect(digest: str) -> None:
        archive = blobs[digest]
        local = _content(cache, digest)
        if local.is_file():
            data = local.read_bytes()
        else:
            data = subprocess.run([
                "curl", "--disable", "--fail", "--silent", "--show-error", "--proto", "=https",
                "--connect-timeout", "15", "--max-time", "180", "--retry", "2", archive.url,
            ], check=True, stdout=subprocess.PIPE).stdout
        _check(data, digest, archive)
        (target / (digest + ".tgz")).write_bytes(data)

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(collect, blobs))
    (target / "inventory.json").write_bytes(inventory)


def _read(root: Path, kit: Path, cache: Optional[Path] = None) -> None:
    inventory, blobs = _inventory(root)
    source = kit / "npm"
    expected = {digest + ".tgz" for digest in blobs} | {"inventory.json"}
    if source.is_symlink() or {p.name for p in source.iterdir()} != expected:
        raise ValueError("Unexpected npm kit contents")
    for path in source.iterdir():
        if path.is_symlink() or not path.is_file():
            raise ValueError(f"Expected regular npm kit file at {path}")
    if (source / "inventory.json").read_bytes() != inventory:
        raise ValueError("npm inventory differs from lockfiles")
    for digest, archive in blobs.items():
        data = (source / (digest + ".tgz")).read_bytes()
        _check(data, digest, archive)
        if cache is not None:
            path = _content(cache, digest)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)


def verify(root: Path, kit: Path) -> None:
    _read(root, kit)


def prepare(root: Path, kit: Path, work: Path) -> dict[str, str]:
    cache = work.resolve() / "npm-cache"
    cache.mkdir(parents=True)
    _read(root, kit, cache)
    return {
        "npm_config_cache": str(cache),
        "npm_config_offline": "true",
        "npm_config_prefer_online": "false",
        "npm_config_audit": "false",
        "npm_config_fund": "false",
        "npm_config_ignore_scripts": "true",
        "npm_config_update_notifier": "false",
    }
