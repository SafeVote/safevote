"""Optional, local-only Git inputs for the Veil workspace pinned by Quint."""
import io
import os
from pathlib import Path
import re
import tarfile
import tempfile

import kit_npm
import kit_wasm


def _sources(root):
    # The npm collector has already matched this file against the locked
    # Quint tarball. Validate path components before touching any checkout.
    path = root / "scripts/kit_veil.json"
    sources = kit_npm._project_json(path.read_bytes(), path).get("sources")
    if (not isinstance(sources, dict) or "veil" not in sources or len(sources) != 12
            or len({name.casefold() for name in sources}) != len(sources)):
        raise ValueError("Expected all 12 Veil sources")
    for name, info in sources.items():
        if (not re.fullmatch("[A-Za-z0-9_-]+", name) or not isinstance(info, dict)
                or set(info) != {"commit", "url"}
                or not isinstance(info["commit"], str)
                or not re.fullmatch("[0-9a-f]{40}", info["commit"])
                or not isinstance(info["url"], str)
                or not re.fullmatch(r"https://github[.]com/[A-Za-z0-9_-]+/[A-Za-z0-9_.-]+", info["url"])):
            raise ValueError("Invalid Veil source")
    return {name: {**info, "pack": name + ".pack"} for name, info in sources.items()}


def acquire(root: Path, kit: Path) -> None:
    local = os.environ.get("SAFEVOTE_KIT_VEIL_PACKAGES")
    if local is None:
        return
    packages = Path(local)
    if not packages.is_absolute() or packages.is_symlink() or not packages.is_dir():
        raise ValueError("Expected an absolute Veil packages directory")
    sources = _sources(root)
    base = kit / "veil"
    base.mkdir()
    for name, info in sources.items():
        source = packages / name
        if (source.is_symlink() or (source / ".git").is_symlink()
                or not (source / ".git").is_dir()):
            raise ValueError(f"Missing local Veil checkout: {name}")
        kit_wasm.collect_git(info, base / info["pack"], source)
    (base / "inventory.json").write_bytes(kit_wasm._inventory(sources))


def _workspace(root, kit, dest):
    _, blobs = kit_npm._inventory(root)
    quint = [(digest, archive) for digest, archive in blobs.items() if archive.veil is not None]
    if len(quint) != 1:
        raise ValueError("Expected one locked Quint archive")
    digest, archive = quint[0]
    blob = kit / "npm" / (digest + ".tgz")
    if blob.is_symlink() or not blob.is_file():
        raise ValueError("Missing locked Quint archive")
    data = blob.read_bytes()
    # Check the same bytes we read below, including tar bounds, paths, npm
    # identity, toolchain, Lake files and the complete set of Git pins.
    kit_npm._check(data, digest, archive)
    (dest / "Quint").mkdir()
    prefix = "dist/src/lean/"
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        for member in tar:
            path = member.name.partition("/")[2]
            if not path.startswith(prefix):
                continue
            name = path.removeprefix(prefix)
            if (path not in kit_npm.VEIL_FILES and name != "Quint.lean"
                    and not re.fullmatch(r"Quint/[A-Za-z0-9_]+[.]lean", name)):
                continue
            if not member.isfile() or not 0 < member.size <= 1024 * 1024:
                raise ValueError("Invalid Quint source")
            with (dest / name).open("xb") as out, tar.extractfile(member) as source:
                out.write(source.read())
    if not (dest / "Quint.lean").exists() or not any((dest / "Quint").iterdir()):
        raise ValueError("Missing Quint library sources")


def _restore(root, kit, work):
    base = kit / "veil"
    if not os.path.lexists(base):
        return
    sources = _sources(root)
    expected = {"inventory.json"} | {info["pack"] for info in sources.values()}
    if (base.is_symlink() or not base.is_dir() or {p.name for p in base.iterdir()} != expected
            or any(p.is_symlink() or not p.is_file() for p in base.iterdir())
            or (base / "inventory.json").read_bytes() != kit_wasm._inventory(sources)):
        raise ValueError("Unexpected Veil inventory")
    # Publish only a complete set. Preserve Veil's one tracked directory
    # link without allowing other packages to redirect a directory.
    dest = work / "veil"
    if os.path.lexists(dest):
        raise FileExistsError(dest)
    with tempfile.TemporaryDirectory(dir=work) as scratch:
        stage = Path(scratch) / "veil"
        packages = stage / ".lake/packages"
        packages.mkdir(parents=True)
        _workspace(root, kit, stage)
        for name, info in sources.items():
            repo = packages / name
            link = (".claude/skills", "../.agents/skills") if name == "veil" else None
            kit_wasm.checkout_git(base, info, repo, directory_link=link)
            # Lake compares this URL to its manifest before using the checkout.
            kit_wasm._git(repo, "remote", "add", "origin", info["url"])
        stage.rename(dest)


def verify(root: Path, kit: Path) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        _restore(root, kit, Path(tmp))


def prepare(root: Path, kit: Path, work: Path) -> dict[str, str]:
    _restore(root, kit, work)
    return {}
