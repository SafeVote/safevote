"""Retain pinned Node, Lean and Veil bootstrap archives. Only acquire uses the network."""

import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import tempfile
from pathlib import Path


def _pin(path: Path, url: str) -> str:
    matches = []
    for line in path.read_text(encoding="ascii").splitlines():
        if not line or line.startswith("#"):
            continue
        fields = re.fullmatch(r"([0-9a-f]{64})  (https://\S+)", line)
        if not fields:
            raise ValueError(f"Malformed pin in {path.name}")
        if fields[2] == url:
            matches.append(fields[1])
    if len(matches) != 1:
        raise ValueError(f"Expected exactly one pin for {url} in {path.name}")
    return matches[0]


def _releases(root: Path) -> dict[str, str]:
    system = platform.system().lower()
    machine = platform.machine().lower()
    if system not in ("darwin", "linux") or machine not in ("x86_64", "arm64", "aarch64"):
        raise ValueError(f"Unsupported toolchain host: {system} {machine}")
    arm = machine != "x86_64"
    node = (root / ".node-version").read_text(encoding="ascii").strip()
    lean = (root / "lean-toolchain").read_text(encoding="ascii").strip()
    version = r"[0-9]+\.[0-9]+\.[0-9]+"
    if not re.fullmatch(version, node) or not re.fullmatch("leanprover/lean4:v" + version, lean):
        raise ValueError("Expected exact Node and Lean releases")
    lean = lean.removeprefix("leanprover/lean4:v")
    node_name = f"node-v{node}-{system}-{'arm64' if arm else 'x64'}.tar.gz"
    lean_name = f"lean-{lean}-{system}{'_aarch64' if arm else ''}.tar.zst"
    node_url = f"https://nodejs.org/dist/v{node}/{node_name}"
    lean_url = f"https://github.com/leanprover/lean4/releases/download/v{lean}/{lean_name}"
    specs = json.loads((root / "specs/package.json").read_text(encoding="utf-8"))
    deps = specs.get("devDependencies") if isinstance(specs, dict) else None
    if not isinstance(deps, dict) or deps.get("@informalsystems/quint") != "0.35.0":
        raise ValueError("Review the Veil bootstrap pins for this Quint version")
    target = "apple-darwin" if system == "darwin" else "unknown-linux-gnu"
    triple = f"{'aarch64' if arm else 'x86_64'}-{target}"
    elan_url = f"https://github.com/leanprover/elan/releases/download/v4.2.4/elan-{triple}.tar.gz"
    return {
        node_url: _pin(root / "node-toolchain.sha256", node_url),
        lean_url: _pin(root / "lean-toolchain.sha256", lean_url),
        elan_url: _pin(root / "scripts/kit_elan.sha256", elan_url),
    }


def _provenance(releases: dict[str, str]) -> bytes:
    return "".join(f"{digest}  {url}\n" for url, digest in releases.items()).encode("ascii")


def _check(path: Path, expected: str) -> None:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    if digest.hexdigest() != expected:
        raise ValueError(f"Toolchain SHA-256 mismatch for {path.name}")


def acquire(root: Path, kit: Path) -> None:
    releases = _releases(root)
    directory = kit / "toolchain"
    directory.mkdir(parents=True)
    cache = os.environ.get("SAFEVOTE_KIT_DOWNLOADS")
    for url, digest in releases.items():
        target = directory / Path(url).name
        if cache:
            local = Path(cache) / target.name
            if local.is_symlink() or not local.is_file():
                raise ValueError(f"Expected a regular cached release at {local}")
            shutil.copyfile(local, target)
        else:
            subprocess.run([
                "curl", "--disable", "--fail", "--silent", "--show-error", "--location",
                "--proto", "=https", "--proto-redir", "=https", "--retry", "3",
                "--connect-timeout", "20", "--output", str(target), url,
            ], check=True)
        _check(target, digest)
    (directory / "SHA256SUMS").write_bytes(_provenance(releases))


def _checked(root: Path, kit: Path, stage: Path = None) -> list[Path]:
    releases = _releases(root)
    directory = kit / "toolchain"
    expected = {Path(url).name for url in releases} | {"SHA256SUMS"}
    if directory.is_symlink() or {p.name for p in directory.iterdir()} != expected:
        raise ValueError("Unexpected toolchain kit contents")
    for path in directory.iterdir():
        if path.is_symlink() or not path.is_file():
            raise ValueError(f"Expected a regular toolchain kit file at {path}")
    if (directory / "SHA256SUMS").read_bytes() != _provenance(releases):
        raise ValueError("Toolchain provenance differs from release pins")
    archives = []
    for url, digest in releases.items():
        source = directory / Path(url).name
        # Extract only from private copies checked against the source pins.
        if stage is not None:
            source = shutil.copyfile(source, stage / source.name)
        _check(source, digest)
        archives.append(source)
    return archives


def verify(root: Path, kit: Path) -> None:
    _checked(root, kit)


def prepare(root: Path, kit: Path, work: Path) -> dict[str, str]:
    tools = work.resolve() / "toolchain"
    tools.mkdir(parents=True)
    node, lean = tools / "node", tools / "lean"
    with tempfile.TemporaryDirectory(dir=tools) as stage:
        # Verify and retain Elan for Veil. The core build uses Lean directly.
        node_tar, lean_tar, _ = _checked(root, kit, Path(stage))
        node.mkdir()
        lean.mkdir()
        options = ["--strip-components", "1", "--no-same-owner"]
        subprocess.run(["tar", "-xzf", node_tar, "-C", node, *options], check=True)
        with subprocess.Popen(["zstd", "-dc", lean_tar], stdout=subprocess.PIPE) as decoder:
            with decoder.stdout as stream:
                subprocess.run(["tar", "-xf", "-", "-C", lean, *options], stdin=stream, check=True)
            if decoder.wait():
                raise ValueError("Could not decompress the Lean release")
    node_bin, lean_bin = node / "bin", lean / "bin"
    for program in (node_bin / "node", node_bin / "npm", lean_bin / "lean", lean_bin / "lake"):
        if not program.is_file() or not os.access(program, os.X_OK):
            raise ValueError(f"Missing toolchain executable: {program}")
    return {
        "PATH": os.pathsep.join((str(node_bin), str(lean_bin), os.environ["PATH"])),
        "LAKE": str(lean_bin / "lake"),
    }
