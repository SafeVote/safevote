"""Build just the actual lean-cvc5 FFI from an approved macOS arm64 Veil kit."""
import argparse
import hashlib
import os
import shlex
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import kit_archive_tools
import kit_cvc5_sdk
import kit_inventory
import kit_toolchain
import kit_veil
import kit_veil_downloads
import kit_wasm


def build(kit, work):
    if not (kit / kit_cvc5_sdk.DIRECTORY).is_dir():
        raise ValueError("this replay requires retained cvc5 SDK headers")
    os.environ.update(kit_archive_tools.prepare(ROOT, kit, work))
    kit_toolchain.prepare(ROOT, kit, work)
    commands = work / "commands"
    commands.mkdir()
    kit_cvc5_sdk.prepare(ROOT, kit, work, commands)
    lean = work / "toolchain/veil-lean"
    for name in ("lean", "lake", "leanc"):
        (commands / name).symlink_to(lean / "bin" / name)
    parent = work / "veil/.lake/packages"
    parent.mkdir(parents=True)
    package = parent / "cvc5"
    kit_wasm.checkout_git(kit / "veil", kit_veil._sources(ROOT)["cvc5"], package)
    env = kit_veil_downloads.prepare(ROOT, kit, work)
    env.update(HOME=str(work), PATH=os.pathsep.join((str(work / "veil-downloads"), str(commands),
                                                     "/usr/bin", "/bin")), LC_ALL="C",
               LEAN_NUM_THREADS="3", LAKE_NO_CACHE="true")
    # Tell the selected compiler to report its actual included headers, without
    # restating any compile flags from the upstream Lake package.
    trace = work / "trace"
    trace.mkdir()
    dependencies = trace / "headers.d"
    probe = trace / "clang"
    probe.write_text("#!/bin/sh\nexec " + shlex.join([str(commands / "clang"), "-MD", "-MF",
                     str(dependencies), "-MT", "ffi.o"]) + ' "$@"\n')
    probe.chmod(0o700)
    for target in ("cvc5Enums", "ffi.o"):
        subprocess.run([commands / "lake", "build", target], cwd=package,
                       env={**env, "PATH": str(trace) + os.pathsep + env["PATH"]}, check=True)
    names = shlex.split(dependencies.read_text().replace("\\\n", " "))
    if not names or names[0] != "ffi.o:":
        raise ValueError("missing Clang dependency report")
    headers = {(package / p).resolve(strict=True) for p in names[1:]}
    sdk = work / kit_cvc5_sdk.DIRECTORY
    if (not all(p.is_relative_to(work) for p in headers) or
            not {sdk / "usr/include/c++/v1/vector", package / "ffi/ffi.cpp", lean / "include/lean/lean.h",
                 package / "cvc5-macOS-arm64-static/include/cvc5/cvc5.h"}.issubset(headers)):
        raise ValueError("cvc5 compile did not use the expected retained inputs")
    print(f"{len(headers)} verified dependency paths, {sum(p.is_relative_to(sdk) for p in headers)} from SDK")
    subprocess.run([commands / "lake", "build", "cvc5Test"], cwd=package, env=env, check=True)
    print(hashlib.sha256((package / ".lake/build/ffi/ffi.o").read_bytes()).hexdigest(), " ffi.o")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kit", type=Path)
    parser.add_argument("--digest", required=True, help="independently approved kit inventory SHA-256")
    args = parser.parse_args()
    kit = args.kit.resolve(strict=True)
    kit_inventory.verify(kit, args.digest)
    with tempfile.TemporaryDirectory() as folder:
        build(kit, Path(folder).resolve())
