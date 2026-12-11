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
import kit_toolchain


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
    cli.add_argument("--digest", required=True)
    args = cli.parse_args()
    kit = args.kit.resolve(strict=True)
    kit_inventory.verify(kit, args.digest)
    with tempfile.TemporaryDirectory() as directory:
        replay(kit, Path(directory).resolve())
