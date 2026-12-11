#!/usr/bin/env python3
"""Build the position-independent Lean modules for an Android arm64 client.

    LEAN4_SRC=/path/to/pinned/lean4 python3 -IB scripts/android_draft_object.py

Offline. Requires the pinned Lake toolchain and a clean Lean source checkout.
Use LLVM_NM to select llvm-nm (from LLVM or an NDK) if it is not on PATH.
The optional --runtime-reference checks only for Lean function names in
one unstripped image (e.g. the portable iOS simulator's DraftBenchmark).
It cannot establish ABI compatibility or loading on a device.

By default this writes only build/android-draft/generated.o. For an
experimental serial probe, set LEAN_VIR_SRC to the pinned lean-vir checkout
and CC_ANDROID to the NDK's aarch64-linux-android28-clang. --link-ndk
also builds build/android-draft/portable/libsafevote.so with static libc++
and checks both JNI links. No APK, installation, device run or private
HACL* adapter. This test-only runtime must not be used concurrently.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import os
from pathlib import Path
import re
import runpy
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
    # The portable runtime is linked only after the relocatable object's
    # section collection. Keep its callbacks into Lean's generated stdlib
    # even when no generated function calls them directly.
    return roots | {"lean_list_to_array", "lean_array_to_list_impl", "lean_io_eprintln"}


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


def combine(prefix, work, objects, nm):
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
    listing = core.output(nm, "--format=posix", "--extern-only", obj)
    return obj, check_symbols(roots, listing)


def ndk_tools(compiler):
    # Do not resolve the driver symlink: its filename selects the API/ABI.
    cc = Path(compiler).absolute()
    cxx = cc.with_name(TARGET + "-clang++")
    if cc.name != TARGET + "-clang" or not all(
            p.is_file() and os.access(p, os.X_OK) for p in
            (cc, cxx, cc.with_name("llvm-nm"), cc.with_name("llvm-readelf"))):
        raise ValueError(f"Set CC_ANDROID to the NDK's {TARGET}-clang driver")
    sysroot = cc.parent.parent / "sysroot/usr"
    if not all((sysroot / path).is_file() for path in
               ("include/android/api-level.h", "include/c++/v1/vector",
                "lib/aarch64-linux-android/28/libc.so", "lib/aarch64-linux-android/libc++_static.a")):
        raise ValueError("Missing NDK arm64 API 28 headers, stubs or static libc++")
    return cc, cxx


def portable_objects(lean, vir, work, cc, cxx, jobs):
    # The serial startup used by the simulator benchmark is platform-neutral.
    # No GMP, task pool or host Lean library. Use the generated object's config.
    inc = work / "include"
    (inc / "githash.h").write_text(f'#define LEAN_GITHASH "{core.LEAN}"\n')
    modules = core.RUNTIME + ["thread", "interrupt", "stackinfo"]
    sources = [lean / "src/runtime" / (name + ".cpp") for name in modules]
    sources += [vir / "wasm/upstream_shim/runtime/io_stubs.cpp",
                ROOT / "tests/clients/ios-runtime.cpp", BRIDGE]
    flags = ["-O2", "-fPIC", "-ffunction-sections", "-fdata-sections", "-DNDEBUG",
             "-DLEAN_BUILD_TYPE=Release", "-DLEAN_DEFAULT_INTERPRETER_PREFER_NATIVE=false",
             "-I", inc, "-I", lean / "src/include", "-I", lean / "src",
             f"-ffile-prefix-map={lean}=lean", f"-ffile-prefix-map={vir}=vir",
             f"-ffile-prefix-map={ROOT}=.", f"-ffile-prefix-map={work}=generated"]

    def compile_one(src):
        obj = work / (src.name + ".o")
        cpp = src.suffix == ".cpp"
        extra = ["-std=c++20" if cpp else "-std=c11"]
        if src.name == "io_stubs.cpp":
            # Init.System.IO already supplies this function on Lean 4.36.
            extra.append("-Dlean_io_eprintln=vir_unused_eprintln")
        core.run(cxx if cpp else cc, *flags, *extra, "-c", src, "-o", obj)
        return obj

    with ThreadPoolExecutor(max_workers=jobs) as pool:
        return list(pool.map(compile_one, sources))


def bridge_exports():
    headers = [BRIDGE.with_name(name) for name in ("safevote.h", "safevote_draft.h")]
    return {name for path in headers for name in re.findall(
        r"^(?:int|void) (safevote_\w+_v1)\(", path.read_text(), re.MULTILINE)}


def check_exports(listing):
    # Only the C ABI may be visible. Internal Lean/stdlib symbols could
    # otherwise interpose on the runtime of another library in the process.
    expected = bridge_exports()
    found = {line.split()[0] for line in listing.splitlines() if line.strip()}
    functions = {line.split()[0] for line in listing.splitlines()
                 if len(line.split()) >= 2 and line.split()[1] == "T"}
    if not expected or found != expected or functions != expected:
        raise ValueError(f"Unexpected Android exports: missing {sorted(expected - functions)}, "
                         f"extra {sorted(found - expected)}")


def link_ndk(lean, vir, work, tools, generated, jobs):
    cc, cxx = tools
    # Reject a host compiler simply renamed to look like an NDK driver.
    target = work / "target.h"
    target.write_text("#include <sys/cdefs.h>\n#include <android/api-level.h>\n"
                      "#if !defined(__aarch64__) || !defined(__BIONIC__) || __ANDROID_API__ != 28\n"
                      '#error "Expected Android arm64 API 28"\n#endif\n')
    for driver, language in ((cc, "c"), (cxx, "c++")):
        core.run(driver, "-x", language, "-fsyntax-only", target)
    objects = portable_objects(lean, vir, work, cc, cxx, jobs)
    exports = work / "exports.map"
    exports.write_text("{ global: " + "; ".join(sorted(bridge_exports())) + "; local: *; };\n")
    lib = work / "libsafevote.so"
    core.run(cxx, "-shared", "-static-libstdc++", "-Wl,-z,defs,-z,text,-z,max-page-size=16384",
             "-Wl,--gc-sections,--no-undefined-version,-soname,libsafevote.so",
             "-Xlinker", f"--version-script={exports}", generated, *objects, "-o", lib)
    check_exports(core.output(cc.with_name("llvm-nm"), "--dynamic", "--defined-only",
                              "--extern-only", "--format=posix", lib))
    # Exercise both JNI links and API 28 dependency checks without a device.
    probe = runpy.run_path(str(ROOT / "scripts/check-android-jni.py"))
    jni = work / "jni"
    jni.mkdir()
    probe["build_native"](jni, cc, [lib])
    return lib


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jobs", type=int, default=3)
    parser.add_argument("--runtime-reference", type=Path, help="compare Lean imports with compiled names")
    parser.add_argument("--link-ndk", action="store_true", help="also link the serial Android probe")
    args = parser.parse_args()
    tools = None
    if args.link_ndk:
        try:
            tools = ndk_tools(os.environ.get("CC_ANDROID", ""))
        except ValueError as error:
            parser.error(str(error))
        vir = core.checkout("lean-vir", core.VIR, "LEAN_VIR_SRC", False)
    if args.jobs < 1:
        parser.error("--jobs must be positive")
    if core.output("lean", "--githash") != core.LEAN:
        parser.error("Use the pinned Lean toolchain")
    nm = os.getenv("LLVM_NM", str(tools[0].with_name("llvm-nm")) if tools else "llvm-nm")
    if not shutil.which(nm):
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
        obj, imports = combine(prefix, work, objects, nm)
        if args.runtime_reference:
            listing = core.output(nm, "--format=posix", "--extern-only",
                                  "--defined-only", args.runtime_reference.resolve())
            print(f"Lean function names in reference: {check_reference(imports, listing)}")
        if tools:
            lib = link_ndk(lean, vir, work, tools, obj, args.jobs)
            candidate = out / "portable"
            candidate.mkdir(exist_ok=True)
            library_digest = hashlib.sha256(lib.read_bytes()).hexdigest()
            lib.replace(candidate / lib.name)
            print(f"build/android-draft/portable/{lib.name} SHA-256 {library_digest}")
        digest = hashlib.sha256(obj.read_bytes()).hexdigest()
        obj.replace(out / obj.name)
        print(f"build/android-draft/{obj.name} SHA-256 {digest}")
        if not tools:
            print(f"Still needed by generated code ({len(imports)} symbols):")
            print(*imports, sep="\n")


if __name__ == "__main__":
    main()
