#!/usr/bin/env python3
"""Build just the position-independent Lean modules for an Android arm64 client.

    LEAN4_SRC=/path/to/pinned/lean4 python3 -IB scripts/android_draft_object.py

Offline. Requires the pinned Lake toolchain and a clean Lean source checkout.
Use LLVM_NM to select llvm-nm (from LLVM or an NDK) if it is not on PATH.
The optional --runtime-reference checks only for Lean function names in
one unstripped image (e.g. the portable iOS simulator's DraftBenchmark).
It cannot establish ABI compatibility or loading on a device.

build/android-draft/generated.o is a relocatable object. A final
NDK build still needs native/safevote.c, matching portable Lean runtime and
initialization, Android system libraries and compiler builtins. This step
uses the generated scalar functions, not the optional private HACL* adapter.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "wasm"))
import build as core  # noqa: E402

TARGET = "aarch64-linux-android28"
BRIDGE = ROOT / "native/safevote.c"


def compile_modules(lean, prefix, work, jobs):
    stdlib = lean / "stage0/stdlib"
    generated = core.dependencies(stdlib, [BRIDGE])
    generated.remove(BRIDGE)
    inc = work / "include"
    (inc / "lean").mkdir(parents=True)
    shutil.copyfile(prefix / "include/lean/version.h", inc / "lean/version.h")
    (inc / "lean/config.h").write_text(
        "#pragma once\n#include <lean/version.h>\n#define LEAN_IS_STAGE0 0\n"
        f'#undef LEAN_PLATFORM_TARGET\n#define LEAN_PLATFORM_TARGET "{TARGET}"\n')
    # Generated C only needs Lean and compiler headers. Do not incorporate
    # the host's SDK, runtime configuration, GMP or libc.
    flags = ["--target=" + TARGET, "-ffreestanding", "-nostdinc",
             "-isystem", prefix / "include/clang", "-I", inc, "-I", lean / "src/include",
             "-std=c11", "-DNDEBUG", "-O2", "-fPIC", "-ffunction-sections", "-fdata-sections",
             f"-ffile-prefix-map={lean}=lean", f"-ffile-prefix-map={ROOT}=.",
             f"-ffile-prefix-map={work}=generated"]

    def compile_one(item):
        index, source = item
        obj = work / f"{index}.o"
        core.run(prefix / "bin/clang", *flags, "-c", source, "-o", obj)
        return obj

    print(f"Compiling {len(generated)} modules for {TARGET}", file=sys.stderr)
    with ThreadPoolExecutor(max_workers=jobs) as pool:
        return list(pool.map(compile_one, enumerate(generated)))


def required_symbols(source: str) -> set[str]:
    roots = set(re.findall(r"\b(?:initialize_safevote_\w+|safevote_lean_\w+_v1)\b", source))
    draft = {"safevote_lean_draft_" + op + "_v1" for op in
             ("present", "refresh", "reissue", "begin", "select", "finish", "cancel")}
    if not draft <= roots or "initialize_safevote_SafeVote_Format2_PrivateDraft" not in roots:
        raise ValueError("Missing native draft roots")
    return roots


def check_symbols(required: set[str], listing: str) -> list[str]:
    defined, imports = set(), set()
    for line in listing.splitlines():
        name, kind, *_ = line.split()
        if kind == "T":
            defined.add(name)
        elif kind == "U":
            imports.add(name)
        elif kind not in ("B", "D", "R"):
            raise ValueError(f"Unexpected external symbol type: {kind} {name}")
    if required - defined:
        raise ValueError(f"Missing generated definitions: {sorted(required - defined)}")
    # No second generated archive should be needed. Review any change to
    # dependencies on the C library or compiler runtime for this target.
    unexpected = sorted(name for name in imports if not name.startswith("lean_")
                        and name not in {"malloc", "__aarch64_ldadd4_relax"})
    if unexpected:
        raise ValueError(f"Unexpected imports from generated code: {unexpected}")
    if not {"lean_initialize_runtime_module", "lean_nat_powmod"} <= imports:
        raise ValueError("Missing portable Lean runtime references")
    return sorted(imports)


def check_reference(imports: list[str], listing: str) -> int:
    # Mach-O prefixes C symbols with an underscore. Compare names only.
    functions = {line.split()[0].removeprefix("_") for line in listing.splitlines()
                 if len(line.split()) >= 2 and line.split()[1] == "T"}
    required = {name for name in imports if name.startswith("lean_")}
    if required - functions:
        raise ValueError(f"Missing runtime function names: {sorted(required - functions)}")
    return len(required)


def combine(prefix, work, objects):
    # Root dead-section elimination in the same initializers and exports as
    # the eventual C bridge. Do not link unrelated entry points or host code.
    roots = required_symbols(BRIDGE.read_text())
    linker = prefix / "bin" / ("ld64.lld" if sys.platform == "darwin" else "ld.lld")
    obj = work / "generated.o"
    subprocess.run([linker, "-flavor", "gnu", "-m", "aarch64elf", "-r", "--gc-sections",
                    *("--undefined=" + name for name in sorted(roots)), "-o", obj.name,
                    *(path.name for path in objects)], cwd=work, check=True)
    with obj.open("rb") as stream:
        header = stream.read(20)
    if header[:7] != b"\x7fELF\x02\x01\x01" or header[16:] != b"\x01\x00\xb7\x00":
        raise ValueError("Expected a little-endian arm64 ELF relocatable object")
    # Exercise the target shared-object relocations and reject text relocations.
    # Runtime symbols are deliberately unresolved. Never publish this trial link.
    subprocess.run([linker, "-flavor", "gnu", "-m", "aarch64elf", "-shared", "-z", "text",
                    "--fatal-warnings", "-o", os.devnull, obj.name], cwd=work, check=True)
    listing = core.output(os.getenv("LLVM_NM", "llvm-nm"), "--format=posix", "--extern-only", obj)
    return obj, check_symbols(roots, listing)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jobs", type=int, default=3)
    parser.add_argument("--runtime-reference", type=Path, help="compare Lean imports with compiled names")
    args = parser.parse_args()
    if args.jobs < 1:
        parser.error("--jobs must be positive")
    if core.output("lean", "--githash") != core.LEAN:
        parser.error("Use the pinned Lean toolchain")
    if not shutil.which(os.getenv("LLVM_NM", "llvm-nm")):
        parser.error("Set LLVM_NM to the path of llvm-nm")
    lean = core.checkout("lean4", core.LEAN, "LEAN4_SRC", False)
    prefix = Path(core.output("lean", "--print-prefix"))
    roots = core.output("lake", "env", "lean", "--run", "scripts/check-format2-imports.lean",
                        "--native-roots").splitlines()
    subprocess.run(["lake", "build", *roots], cwd=ROOT, check=True, stdout=sys.stderr)
    out = ROOT / "build/android-draft"
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        work = Path(tmp)
        objects = compile_modules(lean, prefix, work, args.jobs)
        obj, imports = combine(prefix, work, objects)
        if args.runtime_reference:
            listing = core.output(os.getenv("LLVM_NM", "llvm-nm"), "--format=posix", "--extern-only",
                                  "--defined-only", args.runtime_reference.resolve())
            print(f"Lean function names in reference: {check_reference(imports, listing)}")
        digest = hashlib.sha256(obj.read_bytes()).hexdigest()
        obj.replace(out / obj.name)
        print(f"build/android-draft/{obj.name} SHA-256 {digest}")
        print(f"Still needed by generated code ({len(imports)} symbols):")
        print(*imports, sep="\n")


if __name__ == "__main__":
    main()
