"""Optional offline npm inputs for the two widget builds in the pinned Veil sources."""
import base64
from concurrent.futures import ThreadPoolExecutor
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile

import kit_npm
import kit_veil
import kit_wasm


# SHA-256 of exact upstream compressed bytes, in addition to the locked SHA-512.
# Three Rollup archives contain this one extra dot component. One optional
# OpenBSD binary exceeds the ordinary 64 MiB unpacked bound. Never relax the
# rules for an arbitrary tarball, a future version or SafeVote's own npm trees.
_DOT = "package/./dist/cjs/index.js"
_EXCEPTIONS = {
    "b9469bfaabbaa14ccdb81ab1aef3371f02a7546a02cffb5606747ce681d71e1a": _DOT,
    "ac24c623758c33f54d5b09d8a07bbaa99ea413b209e0e2aea8f158c5e5fedfa4": _DOT,
    "f5eb77e2ce3eb85dd206a575e02a17fcd1926e39062215e3fa99e55ddd75868d": _DOT,
    "0c4a313642f39f911372a6913eedbf8453fe45d5a240c5f26d7763034a7a24bd": "package/rollup.openbsd-x64.node",
}


def _check(data, digest, archive):
    member = _EXCEPTIONS.get(hashlib.sha256(data).hexdigest())
    if member is None:
        kit_npm._check(data, digest, archive)
        return
    if hashlib.sha512(data).hexdigest() != digest:
        raise ValueError("Widget tarball SHA-512 mismatch")
    seen = set()
    copies = {}
    identity = None
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        for item in tar:
            name = item.name.replace("/./", "/") if item.name == member else item.name
            if member == _DOT and name == "package/dist/cjs/index.js":
                if item.name in copies or not item.isfile() or item.size > 1024 * 1024:
                    raise ValueError("Unexpected Rollup member")
                with tar.extractfile(item) as stream:
                    copies[item.name] = stream.read()
                continue
            if (not item.isfile() or not name.startswith("package/") or "\\" in name
                    or any(part in ("", ".", "..") for part in name.split("/")) or name in seen):
                raise ValueError("Unexpected widget archive path")
            seen.add(name)
            if name == "package/package.json":
                with tar.extractfile(item) as stream:
                    project = kit_npm._project_json(stream.read(), Path(name))
                identity = (project.get("name"), project.get("version"))
    if member == _DOT and (len(copies) != 2 or len(set(copies.values())) != 1):
        raise ValueError("Expected two identical Rollup files")
    if identity != archive.manifests["package.json"]:
        raise ValueError("Wrong widget npm identity")


def _inventory(root, kit):
    sources = kit_veil._sources(root)
    locks, blobs, rows = {}, {}, []
    with tempfile.TemporaryDirectory() as tmp:
        for name in ("veil", "proofwidgets"):
            # Only trust files recovered from the exact reviewed Git commit.
            repo = Path(tmp) / name
            info = sources[name]
            pack = kit / "veil" / info["pack"]
            if pack.is_symlink() or not pack.is_file():
                raise ValueError("Missing widget source")
            link = (".claude/skills", "../.agents/skills") if name == "veil" else None
            kit_wasm.checkout_git(pack.parent, info, repo, directory_link=link)
            widget = repo / "widget"
            if (widget.is_symlink() or any(os.path.lexists(widget / f)
                                           for f in (".npmrc", "npm-shrinkwrap.json"))):
                raise ValueError("Unexpected widget npm configuration")
            project, lock = widget / "package.json", widget / "package-lock.json"
            if any(p.is_symlink() or not p.is_file() for p in (project, lock)):
                raise ValueError("Missing widget manifest or lock")
            manifest = kit_npm._project_json(project.read_bytes(), project)
            raw = lock.read_bytes()
            data = kit_npm._project_json(raw, lock)
            packages = data.get("packages")
            if (data.get("lockfileVersion") != 3 or not isinstance(packages, dict)
                    or not isinstance(packages.get(""), dict) or len(packages) < 2):
                raise ValueError("Expected widget npm lockfile v3")
            if any(manifest.get(k) != packages[""].get(k) for k in ("name", "version")):
                raise ValueError("Wrong widget project identity")
            # Upstream declarations use ranges. The Git-pinned locks fix the
            # actual versions, including all transitive and platform packages.
            for group in ("dependencies", "devDependencies", "peerDependencies", "optionalDependencies"):
                deps = manifest.get(group, {})
                if (not isinstance(deps, dict) or packages[""].get(group, {}) != deps
                        or any("node_modules/" + dep not in packages for dep in deps)):
                    raise ValueError("Widget declarations differ from lock")
            locks[name] = {"commit": info["commit"], "sha256": hashlib.sha256(raw).hexdigest()}
            for path, entry in sorted(packages.items()):
                if not path:
                    continue
                if (not isinstance(entry, dict) or not re.fullmatch(
                        r"node_modules/(?:@[\w.-]+/)?[\w.-]+(?:/node_modules/(?:@[\w.-]+/)?[\w.-]+)*",
                        path, re.ASCII) or any(p in (".", "..") for p in path.split("/"))):
                    raise ValueError("Unexpected widget dependency")
                url, integrity = entry.get("resolved"), entry.get("integrity")
                package = entry.get("name", path.split("node_modules/")[-1])
                version = entry.get("version")
                if (not isinstance(url, str) or not kit_npm.TARBALL.fullmatch(url)
                        or not isinstance(integrity, str) or not integrity.startswith("sha512-")
                        or not isinstance(version, str) or not kit_npm.DIRECT_VERSION.fullmatch(version)
                        or not isinstance(package, str) or not package or entry.get("link")):
                    raise ValueError("Expected pinned widget registry package")
                binary = base64.b64decode(integrity[7:], validate=True)
                if len(binary) != 64 or base64.b64encode(binary).decode() != integrity[7:]:
                    raise ValueError("Invalid widget SHA-512")
                digest = binary.hex()
                archive = kit_npm._Archive(url, {"package.json": (package, version)})
                if blobs.setdefault(digest, archive) != archive:
                    raise ValueError("Conflicting widget npm identity")
                rows.append(dict(tree=name, path=path, name=package, version=version,
                                 license=entry.get("license"), resolved=url, integrity=integrity,
                                 blob=digest + ".tgz"))
    return (json.dumps({"locks": locks, "packages": rows}, sort_keys=True, indent=2) + "\n").encode(), blobs


def _enabled(kit):
    base = kit / "veil"
    if not os.path.lexists(base) and not os.path.lexists(kit / "widgets"):
        return False
    if base.is_symlink() or not base.is_dir():
        raise ValueError("Missing Veil sources for widgets")
    return True


def acquire(root: Path, kit: Path) -> None:
    if not _enabled(kit):
        return
    inventory, blobs = _inventory(root, kit)
    dest = kit / "widgets"
    dest.mkdir()
    cache = Path(os.environ.get("npm_config_cache") or os.environ.get("NPM_CONFIG_CACHE")
                 or Path.home() / ".npm")

    def collect(digest):
        archive = blobs[digest]
        path = kit_npm._content(cache, digest)
        if path.is_file():
            data = path.read_bytes()
        else:
            data = subprocess.check_output([
                "curl", "--disable", "--fail", "--silent", "--show-error", "--proto", "=https",
                "--connect-timeout", "15", "--max-time", "180", "--retry", "2", archive.url])
        _check(data, digest, archive)
        (dest / (digest + ".tgz")).write_bytes(data)

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(collect, blobs))
    (dest / "inventory.json").write_bytes(inventory)


def _read(root, kit, cache=None):
    inventory, blobs = _inventory(root, kit)
    base = kit / "widgets"
    names = {digest + ".tgz" for digest in blobs} | {"inventory.json"}
    if (base.is_symlink() or not base.is_dir() or {f.name for f in base.iterdir()} != names
            or any(f.is_symlink() or not f.is_file() for f in base.iterdir())
            or (base / "inventory.json").read_bytes() != inventory):
        raise ValueError("Wrong widget npm inventory")
    for digest, archive in blobs.items():
        data = (base / (digest + ".tgz")).read_bytes()
        _check(data, digest, archive)
        if cache is not None:
            path = kit_npm._content(cache, digest)
            if path.parent.resolve() != path.parent:
                raise ValueError("Unexpected npm cache link")
            path.parent.mkdir(parents=True, exist_ok=True)
            if os.path.lexists(path):
                if path.is_symlink() or not path.is_file() or path.read_bytes() != data:
                    raise ValueError("Conflicting widget npm cache entry")
            else:
                with path.open("xb") as out:
                    out.write(data)


def verify(root: Path, kit: Path) -> None:
    if _enabled(kit):
        _read(root, kit)


def prepare(root: Path, kit: Path, work: Path) -> dict[str, str]:
    if not _enabled(kit):
        return {}
    cache = work.resolve() / "npm-cache"
    if cache.is_symlink():
        raise ValueError("Unexpected npm cache link")
    _read(root, kit, cache)
    return {"npm_config_cache": str(cache), "npm_config_offline": "true",
            "npm_config_ignore_scripts": "true", "npm_config_audit": "false",
            "npm_config_fund": "false", "npm_config_update_notifier": "false"}
