"""Bootstrap both archive executables and extract actual pinned Node and Lean releases."""
import argparse
import hashlib
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import kit_archive_tools
import kit_inventory
import kit_source
import kit_toolchain


def collect(kit):
    """Acquire only the inputs for this regression from the trusted checkout."""
    if not os.environ.get("SAFEVOTE_KIT_ARCHIVE_SOURCES"):
        raise ValueError("supply the four pinned GNU files in SAFEVOTE_KIT_ARCHIVE_SOURCES")
    commit = kit_source._clean_head(ROOT)
    if os.path.lexists(kit):
        raise ValueError("choose a new archive replay kit directory")
    with tempfile.TemporaryDirectory(dir=kit.parent) as temporary:
        stage = Path(temporary) / "kit"
        stage.mkdir(mode=0o700)
        kit_archive_tools.acquire(ROOT, stage)
        kit_toolchain.acquire(ROOT, stage)
        digest = kit_inventory.write(stage, commit)
        stage.rename(kit)
    return digest


def replay(kit, work):
    env = kit_archive_tools.prepare(ROOT, kit, work)
    if not env:
        raise ValueError("collect SAFEVOTE_KIT_ARCHIVE_SOURCES first")
    os.environ.update(env)
    for name in ("gzip", "tar"):
        binary = work / kit_archive_tools.DIRECTORY / "bin" / name
        if Path(shutil.which(name)) != binary:
            raise ValueError(f"wrong {name} in bootstrap PATH")
        subprocess.run([binary, "--version"], check=True)
        print(f"{hashlib.sha256(binary.read_bytes()).hexdigest()}  {name}", flush=True)
    tools = kit_toolchain.prepare(ROOT, kit, work)
    env = {**os.environ, **tools}
    node = work / "toolchain/node/bin/node"
    lean = work / "toolchain/lean/bin/lean"
    for binary in (node, lean):
        subprocess.run([binary, "--version"], env=env, check=True)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("kit", type=Path)
    mode = cli.add_mutually_exclusive_group(required=True)
    mode.add_argument("--digest", help="separately retained kit inventory SHA-256")
    mode.add_argument("--collect", action="store_true", help="prepare just the archive-replay inputs in a new directory")
    args = cli.parse_args()
    if args.collect:
        print(collect(args.kit))
        sys.exit(0)
    kit = args.kit.resolve(strict=True)
    kit_inventory.verify(kit, args.digest)
    with tempfile.TemporaryDirectory() as directory:
        replay(kit, Path(directory).resolve())
