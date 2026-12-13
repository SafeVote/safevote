"""Restore the approved CI action trees offline and syntax-check their JavaScript entry points."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import kit_actions
import kit_build
import kit_inventory
import kit_source
import kit_toolchain


def node_binary(source, kit, work, override, expected):
    binary = work / "node"
    if override is not None:
        shutil.copyfile(override, binary)
        kit_toolchain._check(binary, expected)
    else:
        releases = kit_toolchain._releases(source)
        [(url, pin)] = [(url, pin) for url, pin in releases.items()
                        if url.startswith("https://nodejs.org/dist/")]
        name = Path(url).name
        archive = work / name
        shutil.copyfile(kit / "toolchain" / name, archive)
        kit_toolchain._check(archive, pin)
        with tarfile.open(archive, "r:gz") as package:
            member = package.getmember(name.removesuffix(".tar.gz") + "/bin/node")
            if not member.isfile():
                raise ValueError("Expected a regular Node binary in the pinned archive")
            with package.extractfile(member) as src, binary.open("xb") as dst:
                shutil.copyfileobj(src, dst)
    binary.chmod(0o500)
    return binary


def entrypoints(kit, restored):
    index = json.loads((kit / "ci-actions/index.json").read_text(encoding="utf-8"))
    targets = set()
    for action in index["actions"].values():
        tree = restored / action["repository"] / action["revision"]
        for entry in action["metadata"]["entrypoints"].values():
            path = (tree / entry["path"]).resolve(strict=True)
            if not path.is_relative_to(tree) or not path.is_file():
                raise ValueError("Declared action entry point escapes its restored tree")
            targets.add(path)
    if not targets:
        raise ValueError("No CI action entry points in the approved kit")
    return sorted(targets)


def replay(kit, digest, output, override, expected):
    if os.path.lexists(output) or output.is_relative_to(kit):
        raise ValueError("Choose a new output directory outside the kit")
    commit = kit_inventory.verify(kit, digest)
    if kit_source.verify(ROOT, kit) != commit:
        raise ValueError("Kit inventory and source name different commits")
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        work = Path(tmp).resolve()
        source = kit_source.prepare(ROOT, kit, work)
        node = node_binary(source, kit, work, override, expected)
        restored = kit_actions.prepare(source, kit, work / "restored")
        kit_actions.verify_tree(source, kit, restored)
        targets = entrypoints(kit, restored)
        for path in targets:
            subprocess.run([node, "--check", path], cwd=work, stdin=subprocess.DEVNULL,
                           env={"HOME": str(work), "LC_ALL": "C", "PATH": os.defpath}, check=True)
        # Publish only after every entry point passes. mkdir refuses a concurrent
        # replay or an existing empty directory without replacing either.
        output.mkdir(mode=0o700)
        try:
            (restored / "actions").rename(output / "actions")
        except OSError:
            output.rmdir()
            raise
    print(f"{commit}: restored actions and syntax-checked {len(targets)} distinct entry points")


def main():
    cli = argparse.ArgumentParser(prog=Path(__file__).name, description=__doc__)
    cli.add_argument("kit", type=Path)
    cli.add_argument("--digest", required=True, help="independently approved kit inventory SHA-256")
    cli.add_argument("--output", required=True, type=Path)
    cli.add_argument("--node", type=Path, help="independently pinned Node for a focused kit")
    cli.add_argument("--node-sha256", help="SHA-256 of the explicit Node executable")
    args = cli.parse_args()
    if (args.node is None) != (args.node_sha256 is None):
        cli.error("--node and --node-sha256 must be supplied together")
    kit = args.kit.resolve(strict=True)
    output = args.output.parent.resolve(strict=True) / args.output.name
    replay(kit, args.digest, output, args.node, args.node_sha256)


if __name__ == "__main__":
    # Only the trusted checkout supplies this worker. Start it with the same
    # network boundary as the full kit build and no inherited Node/Git settings.
    worker = "import runpy, sys; runpy.run_path(sys.argv.pop(1))['main']()"
    subprocess.run([*kit_build.isolated_command(), sys.executable, "-IB", "-c", worker,
                    str(Path(__file__).resolve()), *sys.argv[1:]],
                   env={"PATH": os.defpath}, check=True)
