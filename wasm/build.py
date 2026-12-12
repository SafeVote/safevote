#!/usr/bin/env python3
"""Build the browser reactor from the pinned Lean compiler's C output."""

import argparse
import fcntl
import hashlib
import io
import json
import os
import platform
import re
import runpy
import shutil
import signal
import subprocess
import tarfile
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "wasm"
BUILD = ROOT / "build" / "wasm"
DEPS = ROOT / "build" / "wasm-deps"
IR = ROOT / ".lake" / "build" / "ir"
LEAN = "611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9"
VIR = "64497b98aaa39378bc581f2f1e87c4412e2d4154"
SYSROOT_SHA256 = "063bc1b56582b9923e08ac9b89e58789618d851763f01530b3ff20b9e5df0ca3"
SYSROOT = "wasi-sysroot-33.0+m"
SDK_DIGESTS = {
    "arm64-linux": "4f98ee738c7abb45c81a94d1461fc53cc569d1cd01498951c8184d841a027844",
    "arm64-macos": "85c997a2665ead91673b5bb88b7d0df3fc8900df3bfa244f720d478187bbdc78",
    "x86_64-linux": "0ba8b5bfaeb2adf3f29bab5841d76cf5318ab8e1642ea195f88baba1abd47bce",
    "x86_64-macos": "18f3f201ba9734e6a4455b0b6410690395a55e9ffa9f6f5066f66083a94b93b3",
}
RUNTIME = "alloc apply exception hash mpn mpz object object_ref platform utf8".split()


def run(*args):
    subprocess.run(args, cwd=ROOT, check=True)


def output(*args):
    return subprocess.check_output(args, cwd=ROOT, text=True).strip()


def checkout(name, revision, variable, fetch):
    path = Path(os.environ.get(variable, DEPS / name)).resolve()
    if fetch and variable not in os.environ and not path.exists():
        with tempfile.TemporaryDirectory(dir=DEPS) as tmp:
            repo = Path(tmp) / name
            run("git", "init", "-q", repo)
            run("git", "-C", repo, "fetch", "--depth=1",
                f"https://github.com/leanprover/{name}.git", revision)
            run("git", "-C", repo, "checkout", "--detach", "-q", revision)
            repo.rename(path)
    if not path.is_dir():
        raise SystemExit(f"Set {variable} or use --fetch to obtain {name}")
    if output("git", "-C", path, "rev-parse", "HEAD") != revision or output(
        "git", "-C", path, "status", "--porcelain"
    ):
        raise SystemExit(f"Expected clean {name} checkout at {revision}: {path}")
    return path


def sysroot_archive(fetch):
    """Use the same target headers and libraries on every build host.

    The SDK bundled with each host compiler embeds its own build paths in
    libc++abi. Compiler prefix maps cannot rewrite a precompiled library.
    """
    variable = "WASI_SYSROOT_ARCHIVE"
    path = Path(os.environ.get(variable, DEPS / f"{SYSROOT}.tar.gz")).resolve()
    if fetch and variable not in os.environ and not path.exists():
        with tempfile.TemporaryDirectory(dir=DEPS) as tmp:
            archive = Path(tmp) / "sysroot.tar.gz"
            run("curl", "--disable", "--fail", "--location", "--proto", "=https", "-o", archive,
                "https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-33/"
                "wasi-sysroot-33.0%2Bm.tar.gz")
            verify_sysroot(archive)
            archive.replace(path)
    if not path.is_file():
        raise SystemExit(f"Set {variable} or use --fetch to obtain the WASI sysroot")
    return path


def verify_sysroot(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1048576), b""):
            digest.update(chunk)
    if digest.hexdigest() != SYSROOT_SHA256:
        raise SystemExit("WASI sysroot archive failed SHA-256 verification")


def sdk_path(fetch):
    path = Path(os.environ.get("WASI_SDK_PATH", DEPS / "wasi-sdk")).resolve()
    if fetch and "WASI_SDK_PATH" not in os.environ and not path.exists():
        arch = {"aarch64": "arm64"}.get(platform.machine(), platform.machine())
        system = {"Darwin": "macos", "Linux": "linux"}.get(platform.system())
        target = f"{arch}-{system}"
        if target not in SDK_DIGESTS:
            raise SystemExit(f"Unsupported SDK host {target}")
        name = f"wasi-sdk-33.0-{target}"
        url = f"https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-33/{name}.tar.gz"
        with tempfile.TemporaryDirectory(dir=DEPS) as tmp:
            archive = Path(tmp) / "wasi.tar.gz"
            run("curl", "--fail", "--location", "--proto", "=https", "-o", archive, url)
            digest = hashlib.sha256()
            with archive.open("rb") as stream:
                for chunk in iter(lambda: stream.read(1048576), b""):
                    digest.update(chunk)
            if digest.hexdigest() != SDK_DIGESTS[target]:
                raise SystemExit("WASI SDK archive failed SHA-256 verification")
            run("tar", "-xzf", archive, "-C", tmp)
            (Path(tmp) / name).rename(path)
    if not (path / "VERSION").is_file():
        raise SystemExit("Set WASI_SDK_PATH or use --fetch to obtain WASI SDK 33")
    version = (path / "VERSION").read_text().splitlines()
    if version[0].split("+")[0] != "33.0" or not {
        "wasi-libc: 161b3195fc25", "llvm: 4434dabb6991"
    }.issubset(version):
        raise SystemExit(f"Expected WASI SDK 33.0: {path}")
    return path


def dependencies(stdlib, adapters):
    # Follow generated initialization calls. Only the reachable C modules enter
    # the link. Project symbols carry the package prefix emitted by Lake.
    # Lean also emits a call to its own initializer for adapters defining main.
    files = {path.stem: path for path in adapters}
    for base, prefix in [(stdlib, ""), (IR, "safevote_")]:
        for path in base.rglob("*.c"):
            key = "_".join(path.relative_to(base).with_suffix("").parts)
            files[prefix + key] = path
    pending = list(adapters)
    seen = set()
    while pending:
        path = pending.pop()
        if path in seen:
            continue
        seen.add(path)
        for name in re.findall(r"res = initialize_(\w+)\(", path.read_text()):
            if name not in files:
                raise SystemExit(f"Missing generated dependency {name} in {path}")
            pending.append(files[name])
    # Preserve link order independently of the directories chosen by the host.
    return sorted(seen, key=lambda p: (0, p.relative_to(IR)) if p.is_relative_to(IR)
                  else (1, p.relative_to(stdlib)) if p.is_relative_to(stdlib) else (2, p.name))


# https://codeload.github.com/hacl-star/hacl-star/tar.gz/<revision>
# dist/LICENSE.txt (MIT), dist/karamel headers carry their own notices.
HACL = "f557259007db9933442dde10aa995c1b00bd3446"
HACL_SHA256 = "194ea0fe7e79b2a3f385712f9e47258a4a138a3633358a689ce0a52937efd4f4"


def hacl_archive(fetch):
    """Fetch the pinned browser arithmetic source, or use a local archive."""
    if os.environ.get("HACL"):
        return Path(os.environ["HACL"]).resolve()
    path = DEPS / f"hacl-{HACL}.tar.gz"
    if fetch and not path.exists():
        with tempfile.TemporaryDirectory(dir=DEPS) as tmp:
            archive = Path(tmp) / "hacl.tar.gz"
            run("curl", "--fail", "--location", "--proto", "=https", "-o", archive,
                f"https://codeload.github.com/hacl-star/hacl-star/tar.gz/{HACL}")
            if hashlib.sha256(archive.read_bytes()).hexdigest() != HACL_SHA256:
                raise SystemExit("HACL* source archive failed SHA-256 verification")
            archive.replace(path)
    if not path.is_file():
        raise SystemExit("Set HACL to the pinned source archive or use --fetch")
    return path


def hacl_dist(work, path):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != HACL_SHA256:
        raise SystemExit("Expected the pinned HACL* source archive at " + HACL)
    prefix = f"hacl-star-{HACL}/dist/"
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
        for entry in archive:
            if entry.isfile() and (entry.name == prefix + "LICENSE.txt" or
                                   entry.name.startswith((prefix + "portable-gcc-compatible/",
                                                          prefix + "karamel/"))):
                dest = work / entry.name
                if ".." in dest.parts:
                    raise SystemExit("Bad archive path")
                dest.parent.mkdir(parents=True, exist_ok=True)
                with archive.extractfile(entry) as source:
                    dest.write_bytes(source.read())
    dist = work / prefix
    if ("MIT License" not in (dist / "LICENSE.txt").read_text() or
            "Licensed under the Apache 2.0 and MIT Licenses" not in
            (dist / "karamel/include/krml/internal/target.h").read_text()):
        raise SystemExit("Missing HACL* or KaRaMeL license notice")
    return dist


def test_hacl_alloc(work, dist, sdk=None, wide=False, *, sysroot=None):
    """Inject failures only in a separate test executable."""
    portable = dist / "portable-gcc-compatible"
    flags = [os.environ.get("CC", "cc")] if not sdk else [
        sdk / "bin/clang", "--target=wasm32-wasip1", f"--sysroot={sysroot}", "-D__USE_SYSTEM_ENDIAN_H__"]
    flags += ["-std=c11", "-O2", "-D_DEFAULT_SOURCE", f"-I{portable}",
              f"-I{dist}/karamel/include", f"-I{dist}/karamel/krmllib/dist/minimal"]
    if sdk:
        # HACL* diagnostics include __FILE__. Keep the disposable probe
        # independent of the checkout and its randomized extraction path.
        flags += [f"-ffile-prefix-map={dist}=hacl", f"-ffile-prefix-map={SRC}=wasm"]
    if wide:
        flags.append("-DSAFEVOTE_HACL_64")
    source = "Hacl_Bignum4096.c" if wide else "Hacl_Bignum4096_32.c"
    objects = []
    for name in ([source, "Hacl_GenericField32.c"] if sdk else [source]):
        obj = work / (name + ".alloc.o")
        run(*flags, "-include", SRC / "hacl-alloc.h", "-Dmalloc=probe_malloc", "-Dcalloc=probe_calloc",
            "-c", portable / name, "-o", obj)
        objects.append(obj)
    command = [*flags, *objects, SRC / "test-hacl-alloc.c", portable / "Hacl_Bignum.c"]
    if sdk:
        module = work / "alloc.wasm"
        run(*command, "-mexec-model=reactor", "-Wl,--export=probe,--export=probe_field,--export=allocations",
            "-Wl,--export=scratch,--export=__stack_pointer", "-o", module)
        # Second disposable link only: retain the unmodified HACL* executable
        # above for the normal/post-kernel comparison and stack-depth baseline.
        patched, core = runpy.run_path(str(SRC / "test-hacl-interrupt.py"))["sources"](work, portable)
        test_flags = [*flags, f"-ffile-prefix-map={work}=probe"]
        obj = work / "during.o"
        run(*test_flags, "-include", SRC / "hacl-alloc.h", "-Dmalloc=probe_malloc",
            "-Dcalloc=probe_calloc", "-c", patched, "-o", obj)
        during = work / "during.wasm"
        run(*test_flags, "-DSV_HACL_INTERRUPT_PROBE", obj, objects[1], SRC / "test-hacl-alloc.c",
            core, "-mexec-model=reactor", "-Wl,--export=scratch,--export=__stack_pointer",
            "-Wl,--export=probe_site_address,--export=probe", "-o", during)
        run("node", "wasm/test-hacl-alloc.ts", module, during)
    else:
        probe = work / "alloc"
        run(*command, "-o", probe)
        run(probe, "0")
        for fail in range(1, 4):
            result = subprocess.run([probe, str(fail)], cwd=work)
            if result.returncode not in (-signal.SIGILL, -signal.SIGTRAP):
                raise SystemExit(f"HACL* allocation {fail} did not trap")
        print("Native HACL* context passed and all three allocation failures trapped.", flush=True)


def check_draft_calls(sdk, compiled, symbols, private_powers):
    # A live wrapper alone cannot show that both commitments still use it.
    # Inspect the two live callers' direct relocations before linker wrapping.
    power, product = private_powers
    profile = "lp_safevote_SafeVote_Profile_"
    for module, function, expected in (
        ("ContestProof", "liftedDraw___redArg", [power, profile + "Scalar256_ofMark___redArg", product]),
        ("ProofAssembly", "encodeBranch", [product, profile + "point"] * 2),
    ):
        caller = (f"lp_safevote___private_SafeVote_Format2_{module}_0__"
                  f"SafeVote_Format2_ContestProof_{function}")
        obj = compiled.get(IR / "SafeVote/Format2" / f"{module}.c")
        if not obj or caller not in symbols:
            raise SystemExit(f"Missing live draft caller: {function}")
        text = output(sdk / "bin/llvm-objdump", "-dr", f"--disassemble-symbols={caller}", obj)
        calls = re.findall(r"R_WASM_FUNCTION_INDEX_LEB\s+(\S+)", text)
        routed = [name.removesuffix("+0") for name in calls
                  if name.startswith(("lp_safevote_", "lean_nat_powmod"))]
        if (re.findall(r"<([^>]+)>:", text) != [caller] or "call_indirect" in text
                or routed != expected):
            raise SystemExit(f"Unexpected draft power calls: {function}")


def notices(lean, vir, dist):
    return {
        "SafeVote-LICENSE": (ROOT / "LICENSE").read_bytes(),
        "lean4-hash-LICENSE": (ROOT / "third_party/lean4-hash/LICENSE").read_bytes(),
        "Lean-LICENSE": (lean / "LICENSE").read_bytes(),
        "Lean-LICENSES": (lean / "LICENSES").read_bytes(),
        "VIR-LICENSE": (vir / "LICENSE").read_bytes(),
        "VIR-NOTICE": (vir / "NOTICE").read_bytes(),
        **hacl_notices(dist),
    }


def hacl_notices(dist):
    return {
        "HACL-LICENSE": (dist / "LICENSE.txt").read_bytes(),
        "KaRaMeL-NOTICE": (b"KaRaMeL headers. Copyright (c) INRIA and Microsoft Corporation. "
                           b"All rights reserved. Licensed under the Apache 2.0 and MIT Licenses.\n"),
    }


def check_public_exports(module, operations):
    """Check the linked ABI in the Python-only container build stage."""
    uint = runpy.run_path(str(SRC / "check-draft-routing.py"))["uint"]
    if not module.startswith(b"\0asm\x01\0\0\0"):
        raise ValueError("Missing core Wasm header")
    expected = {b"memory": 2, **{name.encode(): 0 for name in (
        "_initialize", "malloc", "free", "start", *operations)}}
    pos, seen = 8, False
    while pos < len(module):
        tag = module[pos]
        length, start = uint(module, pos + 1)
        pos = start + length
        if pos > len(module):
            raise ValueError("Truncated Wasm section")
        if tag != 7:
            continue
        if seen:
            raise ValueError("Repeated export section")
        seen = True
        data = module[start:pos]
        count, at = uint(data, 0)
        if count != len(expected):
            raise ValueError("Unexpected number of public exports")
        for _ in range(count):
            n, at = uint(data, at)
            end = at + n
            if end >= len(data) or expected.pop(data[at:end], None) != data[end]:
                raise ValueError("Unexpected public export name or kind")
            _, at = uint(data, end + 1)
        if at != len(data):
            raise ValueError("Trailing export data")
    if expected:
        raise ValueError("Missing public exports")


def bind_draft_map(target, link_map):
    # The stripped module contains no names. Keep its association with the
    # freshly linked symbols in local inspection data only.
    raw = link_map.read_bytes()
    module = hashlib.sha256(target.read_bytes()).hexdigest()
    symbols = hashlib.sha256(raw).hexdigest()
    link_map.write_bytes(f"# SafeVote draft v1 {module} {symbols}\n".encode("ascii") + raw)


def link_evidence(link, objects, sources, adapter, lean, vir, sdk, sysroot, dist, target, link_map):
    """Record actual ordered linker inputs using stable origin names in place of temporary paths."""
    argv = {str(sdk / "bin/clang++"): "sdk/bin/clang++", str(target): target.name,
            f"--sysroot={sysroot}": "--sysroot=wasi-sysroot", f"-Map={link_map}": "-Map=reactor.map"}
    roots = ((IR, "project-ir"), (dist, "hacl/dist"), (lean, "lean4"), (vir, "lean-vir"), (ROOT, "source"))
    if len(objects) != len(sources):
        raise SystemExit("Incomplete reactor object map")
    for obj, path in zip(objects, sources):
        if path == adapter:
            name = "entry/" + adapter.name
        else:
            name = next((prefix + "/" + path.relative_to(root).as_posix()
                         for root, prefix in roots if path.is_relative_to(root)), None)
        if not name:
            raise SystemExit("Unrecognized reactor object source")
        argv[str(obj)] = "object:" + name
    result = []
    for arg in map(str, link):
        if arg in argv:
            result.append(argv[arg])
        elif not arg.startswith("-") or "/" in arg or "\\" in arg:
            raise SystemExit("Unrecognized reactor linker argument")
        else:
            result.append(arg)
    return {"sha256": hashlib.sha256(target.read_bytes()).hexdigest(), "link": result}


def build(work, lean, vir, sdk, jobs, kind, *, sysroot, hacl=None, compare=False, measure_only=False,
          benchmark=False, profile_tally=False, tally_ballots=None, keep_link_map=False, device_pair=False):
    if (kind not in ("draft", "format2", "cbor", "choices") or (measure_only and not compare)
            or (device_pair and (not compare or kind != "draft"))
            or (compare and benchmark) or ((compare or benchmark) and not hacl)
            or bool(hacl) != (kind not in ("cbor", "choices") and not profile_tally)):
        raise SystemExit("Invalid reactor configuration")
    if (profile_tally and kind != "format2") or (tally_ballots and not profile_tally):
        raise SystemExit("Tally profiling requires the Format 2 verifier")
    dist = hacl_dist(work, hacl) if hacl else None
    use_hacl = dist is not None and not compare
    if compare:
        for name, content in notices(lean, vir, dist).items():
            notice = BUILD / name
            if not notice.is_file() or notice.read_bytes() != content:
                raise SystemExit(f"Installed browser notice mismatch: {name}")
    source_dir = "wasm"
    if kind == "choices":
        module, driver, source_dir = "BenchmarkChoiceNames", "benchmark-choices.c", "tests"
        target, exports = work / "choices.wasm", []
    elif kind == "draft":
        module, driver = "BrowserDraft", "draft.c"
        target, exports = work / "draft.wasm", ["draft_present", "draft_refresh", "draft_reissue", "draft_begin", "draft_select", "draft_finish", "draft_challenge", "draft_cancel", "draft_size"]
    elif kind == "format2":
        module, driver = "BrowserFormat2", "format2.c"
        target, exports = work / "format2.wasm", ["check_cbor", "decode_log_entry", "verify_proof", "verify_checkpoint", "verify_receipt", "verify_recorded", "verify_extension", "verify_tally", "verify_open_tally", "verify_disposition", "verify_agreement", "verify_definition", "verify_amended_ballot", "verify_admissions", "verify_opening", "verify_observer_history", "verify_observer_approval", "assess_observer_history", "check_pending", "check_pending_pair", "verify_amended_canvass", "verify_amended_tally", "verify_receipt_lookup", "verify_open_receipt", "observer_continuity", "verify_amended_receipt", "verify_amended_agreement", "verify_agreement_report", "verify_amended_agreement_report", "verify_review"]
    else:
        module, driver = "BrowserCbor", "cbor.c"
        target, exports = work / "cbor.wasm", ["cbor_line", "log_line"]
        run("lake", "build", "safevote-diagnostics")
    # The verifier parity suite also checks the CBOR and log batch corpora.
    if kind == "format2" and (compare or benchmark) and not measure_only:
        run("lake", "build", "safevote", "safevote-diagnostics")
    elif profile_tally:
        run("lake", "build", "safevote")
    adapter = work / (module + ".c")
    # Lake builds the adapter’s actual imports, including on an empty checkout.
    entry = Path(source_dir) / f"{module}.lean"
    output("lake", "lean", entry, "--", "--deps")
    # The C driver links initialize_BrowserFormat2 (or the corresponding entry).
    # Compile with an explicit module root so its initializer has that exact name.
    run("lake", "env", "lean", "-R", source_dir, "-c", adapter, entry)

    inc = work / "include"
    (inc / "lean").mkdir(parents=True)
    prefix = Path(output("lake", "env", "lean", "--print-prefix"))
    shutil.copyfile(prefix / "include/lean/version.h", inc / "lean/version.h")
    # A fixed target keeps the build host out of the Wasm bytes. The plain
    # WASI target selects Lean's portable proof paths. The HACL* variant
    # routes group powers through the wrapped runtime operation instead.
    platform_target = "wasm32-wasip1-hacl" if use_hacl else "wasm32-wasip1"
    if use_hacl and kind == "format2":
        platform_target += "-public"
    config = "#pragma once\n#include <lean/version.h>\n#define LEAN_IS_STAGE0 0\n"
    config += f'#undef LEAN_PLATFORM_TARGET\n#define LEAN_PLATFORM_TARGET "{platform_target}"\n'
    (inc / "lean/config.h").write_text(config)
    (inc / "githash.h").write_text(f'#define LEAN_GITHASH "{LEAN}"\n')
    runtime = lean / "src/runtime"
    shim = vir / "wasm/upstream_shim/runtime"
    sources = [runtime / (name + ".cpp") for name in RUNTIME]
    sources += [shim / "once.cpp", SRC / driver, SRC / "host.cpp", shim / "io_stubs.cpp"]
    arithmetic = []
    if dist:
        portable = dist / "portable-gcc-compatible"
        arithmetic = [SRC / "benchmark-hacl.c", portable / "Hacl_Bignum.c",
                      portable / "Hacl_Bignum4096_32.c"]
        if kind == "format2":
            arithmetic.append(portable / "Hacl_GenericField32.c")
    generated = dependencies(lean / "stage0/stdlib", [adapter])
    sources += generated
    generated_paths = set(generated)
    print(f"Compiling {len(sources) + len(arithmetic)} files with {jobs} workers", flush=True)
    flags = [
        "--target=wasm32-wasip1", f"--sysroot={sysroot}", "-DNDEBUG", "-DLEAN_BUILD_TYPE=Release",
        "-DLEAN_DEFAULT_INTERPRETER_PREFER_NATIVE=false",
        f"-I{inc}", f"-I{lean}/src/include", f"-I{lean}/src",
        "-ffunction-sections", "-fdata-sections", "-O2",
        f"-ffile-prefix-map={ROOT}=.", f"-ffile-prefix-map={work}=generated",
        f"-ffile-prefix-map={lean}=lean4", f"-ffile-prefix-map={vir}=lean-vir",
        f"-ffile-prefix-map={sdk}=wasi-sdk", f"-ffile-prefix-map={sysroot}=wasi-sysroot",
    ]

    def compile_one(item):
        index, source = item
        obj = work / f"{index}.o"
        cpp = source.suffix == ".cpp"
        compiler = sdk / "bin" / ("clang++" if cpp else "clang")
        extra = ["-std=c++20" if cpp else "-std=c11"]
        if dist and kind == "format2" and source.name in ("benchmark-hacl.c", "test-hacl.c"):
            extra.append("-DSV_HACL_PUBLIC_PRODUCT")
        if dist and (source.parent == portable or source.name in ("benchmark-hacl.c", "test-hacl.c")):
            extra.extend(["-D__USE_SYSTEM_ENDIAN_H__", "-D_DEFAULT_SOURCE", f"-I{portable}",
                          f"-I{dist}/karamel/include", f"-I{dist}/karamel/krmllib/dist/minimal"])
        if dist and source.parent == portable:
            extra.extend(["-include", str(SRC / "hacl-alloc.h")])
        if source in generated_paths:
            # Lean's pinned lean.h uses this switch for LEAN_SCALAR_PTR_LITERAL:
            # wasm32 needs two pointer slots per eight bytes (SHA-512 and Keccak).
            # Never select the Emscripten runtime in the WASI C++ sources.
            extra.extend(["-DLEAN_EMSCRIPTEN", "-include", str(SRC / "lean-layout.h")])
        if source.name == "object.cpp":
            # Use VIR's single-threaded once cells instead of native atomic wait.
            extra.extend(f"-Dlean_{k}_once_cold=upstream_{k}_once_cold"
                         for k in "obj uint8 uint16 uint32 uint64 usize float32 float".split())
        if source.name == "io_stubs.cpp":
            # Init.System.IO already defines this function on Lean 4.36.
            extra.append("-Dlean_io_eprintln=vir_unused_eprintln")
        if source.parent != SRC:
            extra.append("-w")
        run(compiler, *flags, *extra, "-c", source, "-o", obj)
        return obj

    with ThreadPoolExecutor(jobs) as pool:
        objects = list(pool.map(compile_one, enumerate(sources + arithmetic)))
    # The disposable portable comparison must link neither the adapter nor
    # its wrapper. Only the separate edge probe uses them in that build.
    wrapped = [*objects, "-Wl,--wrap=lean_nat_powmod"]
    # Both noinline definitions live in a separate object. Each base and
    # 32-byte exponent is borrowed. The fused call also keeps both power
    # results in word buffers until the final product has been reduced.
    private_powers = ("lp_safevote_SafeVote_Profile_Scalar256_power",
                      "lp_safevote_SafeVote_Profile_Scalar256_powerProduct")
    public_product = "lp_safevote_SafeVote_Profile_PublicProof_publicProduct"
    if kind == "format2":
        wrapped.append(f"-Wl,--wrap={public_product}")
    if kind == "draft":
        wrapped.extend(f"-Wl,--wrap={name}" for name in private_powers)
    linked = wrapped if use_hacl else objects[:len(sources)]
    link_map = work / "reactor.map"
    count_allocations = kind == "choices" and os.environ.get("SV_CHOICE_ALLOCATIONS") == "1"
    if count_allocations:
        linked = [*linked, "-Wl,--wrap=malloc"]
    link = [sdk / "bin/clang++", "--target=wasm32-wasip1", f"--sysroot={sysroot}", "-mexec-model=reactor", *linked,
        "-Xlinker", f"-Map={link_map}",
        "-Wl,--export=start", *(f"-Wl,--export={name}" for name in exports),
        "-Wl,--export=malloc,--export=free,--max-memory=268435456",
        "-Wl,--gc-sections,-z,stack-size=8388608",
        "-Wl,--strip-debug" if profile_tally else "-Wl,--strip-all", "-o", target]
    run(*link)
    # Check live sections after garbage collection, before installing the
    # stripped binary. Compiling an adapter alone does not prove it was linked.
    symbols = {line.split()[-1] for line in link_map.read_text().splitlines() if line.strip()}
    for symbol in ("__wrap_lean_nat_powmod", "Hacl_Bignum4096_32_mod_exp_consttime_precomp"):
        if (symbol in symbols) != use_hacl:
            raise SystemExit(f"Unexpected arithmetic backend in {kind}: {symbol}")
    for symbol in ("__wrap_" + public_product, "Hacl_GenericField32_mul", "Hacl_GenericField32_sqr"):
        if (symbol in symbols) != (use_hacl and kind == "format2"):
            raise SystemExit(f"Unexpected public product routing in {kind}: {symbol}")
    if kind == "format2":
        if use_hacl and public_product in symbols:
            raise SystemExit("Unexpected Lean public power-pair fallback")
        check_public_exports(target.read_bytes(), exports)
    if ("Hacl_Bignum4096_32_mod_precomp" in symbols) != (use_hacl and kind == "draft"):
        raise SystemExit(f"Unexpected wide product reducer in {kind}")
    if use_hacl and kind == "draft" and "Hacl_Bignum4096_32_mul" not in symbols:
        raise SystemExit("Missing wide product in draft")
    for name in private_powers:
        if ("__wrap_" + name in symbols) != (use_hacl and kind == "draft"):
            raise SystemExit(f"Unexpected byte exponent adapter in {kind}: {name}")
        if (name in symbols) != (not use_hacl and kind == "draft"):
            raise SystemExit(f"Unexpected natural-number exponent fallback in {kind}: {name}")
    if kind == "draft":
        check_draft_calls(sdk, dict(zip(sources, objects)), symbols, private_powers)
        if use_hacl:
            bind_draft_map(target, link_map)
            run("python3", "-IB", SRC / "check-draft-routing.py", target, link_map, sdk / "bin/llvm-objdump")
    if kind == "choices":
        run("node", "wasm/benchmark-choices.ts", target)
        if os.environ.get("SV_CHECK_CHOICE_FACTORS") == "1":
            if count_allocations or "SV_CHOICE_FACTORS" in os.environ:
                raise SystemExit("Choose the full check or one choice benchmark")
            for mode in ("SV_CHOICE_FACTORS", "SV_CHOICE_ALLOCATIONS"):
                # Reuse the same objects. Only the last, untimed run counts malloc.
                if mode == "SV_CHOICE_ALLOCATIONS":
                    run(*link, "-Wl,--wrap=malloc")
                subprocess.run(["node", "wasm/benchmark-choices.ts", target], cwd=ROOT,
                               check=True, env={**os.environ, mode: "1"})
            # The allocation link also measures each stage of the option-list hash.
            subprocess.run(["node", "wasm/benchmark-choices.ts", target], cwd=ROOT,
                           check=True, env={**os.environ, "SV_CHOICE_ALLOCATIONS": "1",
                                            "SV_CHOICE_SHA": "1"})
        return
    if profile_tally:
        # Function names are for local sampling only. Never install this module.
        if tally_ballots:
            for i, n in enumerate(tally_ballots):
                folder = work / f"synthetic-{i}"
                print(f"Profiling {n} synthetic signed ballots", flush=True)
                output("node", "tests/generate-views.ts", "--scale", str(n), folder)
                run("node", "wasm/profile-tally.ts", target, folder, str(n))
        else:
            run("node", "wasm/profile-tally.ts", target)
        return
    if compare or benchmark:
        # Keep the probes out of both shipped and comparison modules.
        probe = work / "edges.wasm"
        schedule = []
        if kind == "format2":
            schedule = ["-Wl,--export=hacl_public_edge,--export=hacl_public_invalid"]
            schedule += [f"-Wl,--wrap=Hacl_GenericField32_{name}"
                         for name in ("field_init", "to_field", "one", "mul", "sqr", "from_field")]
        if kind == "draft":
            # Interpose only at this disposable link, using the same compiled
            # scalar objects as the draft. Never export a probe from a worker.
            schedule = [
                compile_one(("schedule", SRC / "test-scalar-schedule.c")),
                "-Wl,--export=scalar_schedule",
                "-Wl,--wrap=lp_safevote___private_SafeVote_Profile_ScalarAdd_0__SafeVote_Profile_Scalar256_addBytes",
                "-Wl,--wrap=lp_safevote___private_SafeVote_Profile_Scalar256_0__SafeVote_Profile_Scalar256_selected",
            ]
        run(sdk / "bin/clang++", "--target=wasm32-wasip1", f"--sysroot={sysroot}", "-mexec-model=reactor", *wrapped,
            *schedule, compile_one(("edges", SRC / "test-hacl.c")), "-Wl,--export=start,--export=hacl_edge,--export=hacl_bytes_edge",
            "-Wl,--max-memory=268435456,--gc-sections,--strip-all,-z,stack-size=8388608", "-o", probe)
        run("node", "wasm/test-hacl.ts", probe, kind)
        test_hacl_alloc(work, dist, sdk, sysroot=sysroot)
        binary = target.read_bytes()
        # The full comparison already has the validated portable object.
        # Reuse it to test the offline phone page without a second compilation.
        paired_page = compare and kind == "draft" and not measure_only
        if paired_page:
            subprocess.run(["node", "wasm/draft-device.ts", "--paired"], cwd=ROOT, input=binary, check=True)
            if device_pair:
                return
            run("node", "wasm/test-check-draft-pairs.ts")
        backend = "portable" if compare else "hacl"
        print(f"Disposable {backend} {kind} parity", hashlib.sha256(binary).hexdigest(), flush=True)
        for engine in ("chromium", "webkit"):
            env = {**os.environ, "SV_ENGINE": engine}
            if not measure_only:
                suite = ["node", f"wasm/test-{kind}.ts"]
                if compare:
                    subprocess.run(suite, cwd=ROOT, check=True, env=env)
                subprocess.run([*suite, f"--benchmark-{backend}"], cwd=ROOT, input=binary,
                               check=True, env=env)
            if compare:
                subprocess.run(["node", "wasm/test-hacl-pair.ts", kind], cwd=ROOT, input=binary,
                               check=True, env=env)
            if measure_only and kind == "format2":
                subprocess.run(["node", "wasm/test-hacl-pair.ts", kind, "--districts"], cwd=ROOT,
                               input=binary, check=True, env=env)
            if paired_page:
                subprocess.run(["node", "wasm/test-draft-device.ts", "--paired"], cwd=ROOT,
                               check=True, env=env)
        return
    if kind == "cbor":
        print("Disposable CBOR and log module", hashlib.sha256(target.read_bytes()).hexdigest(), flush=True)
        for engine in ("chromium", "webkit"):
            subprocess.run(["node", "wasm/test-cbor.ts", target], cwd=ROOT, check=True,
                           env={**os.environ, "SV_ENGINE": engine})
        return
    for name, content in notices(lean, vir, dist).items():
        (BUILD / name).write_bytes(content)
    evidence = link_evidence(link, objects, sources + arithmetic, adapter, lean, vir, sdk, sysroot, dist,
                             target, link_map)
    # Publish the successful link record before its module. A reader checks
    # the embedded digest, so an interrupted or concurrent install fails closed.
    record = work / (target.name + ".json")
    record.write_text(json.dumps(evidence, separators=(",", ":")) + "\n", encoding="ascii")
    record.replace(BUILD / record.name)
    install(BUILD, target, link_map if keep_link_map else None)


def install(directory, target, link_map=None):
    artifact = directory / target.name
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    if link_map is not None:
        # Publish the checked map first. An interruption can leave an extra
        # map, but the installed module's digest still selects the right one.
        maps = directory.with_name("wasm-maps")
        if maps.is_symlink():
            raise SystemExit("Expected a local linker map directory")
        maps.mkdir(exist_ok=True)
        retained = maps / f"{target.name}.{digest}.map"
        link_map.replace(retained)
    target.replace(artifact)
    if link_map is not None:
        print("Linker map", retained)
    print(artifact, digest)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--fetch", action="store_true", help="download missing pinned inputs")
    parser.add_argument("--keep-link-map", action="store_true",
                        help="keep the installed module's linker map under build/wasm-maps by SHA-256")
    reactor = parser.add_mutually_exclusive_group()
    reactor.add_argument("--format2", action="store_true",
                         help="build the HACL* Format 2 verifier (default)")
    reactor.add_argument("--draft", action="store_true",
                         help="build the isolated HACL* private draft reactor")
    reactor.add_argument("--test-cbor", action="store_true",
                         help="test the encoding and log vectors offline in both browsers")
    reactor.add_argument("--test-hacl-alloc", action="store_true",
                         help="check HACL* allocation and browser worker cleanup in isolation")
    reactor.add_argument("--hacl-web", action="store_true",
                         help="compare both installed HACL* reactors with disposable portable builds")
    reactor.add_argument("--draft-device-pair", action="store_true",
                         help="build the offline phone comparison with a disposable portable draft")
    reactor.add_argument("--measure-hacl-pairs", action="store_true",
                         help="time both backends on signed fixtures only, without the full browser suite")
    for name in ("draft", "format2"):
        reactor.add_argument(f"--benchmark-hacl-{name}", type=Path, metavar="ARCHIVE",
                             help=f"check the disposable HACL* {name} module in both browsers")
    reactor.add_argument("--benchmark-choices", action="store_true",
                         help="time the Lean named-choice benchmark in disposable local V8 Wasm")
    reactor.add_argument("--profile-tally", action="store_true",
                         help="sample the signed synthetic SVT1 recount in local V8 and discard the module")
    parser.add_argument("--tally-ballots", type=int, metavar="N", action="append",
                        help="profile 1–64 synthetic signed ballots with --profile-tally (repeatable)")
    args = parser.parse_args()
    compare = args.hacl_web or args.measure_hacl_pairs or args.draft_device_pair
    benchmark = args.benchmark_hacl_draft or args.benchmark_hacl_format2
    portable_probe = args.test_cbor or args.profile_tally or args.benchmark_choices
    if args.keep_link_map and (compare or benchmark or portable_probe or args.test_hacl_alloc):
        parser.error("--keep-link-map requires an installed draft or Format 2 build")
    if args.measure_hacl_pairs:
        os.environ.setdefault("SV_HACL_PAIRS", "4")
    if compare and not args.draft_device_pair and os.environ.get("SV_HACL_PAIRS", "1") not in {str(i) for i in range(1, 11)}:
        parser.error("SV_HACL_PAIRS must be between 1 and 10")
    if args.tally_ballots and (not args.profile_tally or len(args.tally_ballots) > 8 or
                               any(n < 1 or n > 64 for n in args.tally_ballots)):
        parser.error("--tally-ballots needs --profile-tally and up to eight sizes between 1 and 64")
    if LEAN not in output("lake", "env", "lean", "--version"):
        raise SystemExit(f"Use Lean at {LEAN}, as pinned in lean-toolchain")
    jobs = int(os.environ.get("WASM_JOBS", min(10, os.cpu_count() or 1)))
    if jobs < 1:
        raise SystemExit("WASM_JOBS must be positive")
    DEPS.mkdir(parents=True, exist_ok=True)
    # Parallel make targets share downloads, never partially populated inputs.
    with (DEPS / ".fetch.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        archive = None if portable_probe else benchmark or hacl_archive(args.fetch)
        if not args.test_hacl_alloc:
            lean = checkout("lean4", LEAN, "LEAN4_SRC", args.fetch)
            vir = checkout("lean-vir", VIR, "LEAN_VIR_SRC", args.fetch)
        sdk = sdk_path(args.fetch)
        target_archive = sysroot_archive(args.fetch)
    BUILD.mkdir(parents=True, exist_ok=True)
    if compare:
        kinds = ("draft",) if args.draft_device_pair else ("format2", "draft")
        for kind in kinds:
            if not (BUILD / f"{kind}.wasm").is_file():
                if args.draft_device_pair:
                    raise SystemExit("Run make wasm-draft first")
                raise SystemExit("Run make wasm to build both HACL* reactors")
    elif args.draft or args.benchmark_hacl_draft:
        kinds = ("draft",)
    elif args.benchmark_choices:
        kinds = ("choices",)
    elif args.test_cbor:
        kinds = ("cbor",)
    else:
        kinds = ("format2",)
    with tempfile.TemporaryDirectory(dir=BUILD) as stage:
        # Verify and unpack a private snapshot, including when replaying a kit.
        snapshot = Path(stage) / "sysroot.tar.gz"
        shutil.copyfile(target_archive, snapshot)
        verify_sysroot(snapshot)
        run("tar", "-xzf", snapshot, "-C", stage)
        sysroot = Path(stage) / SYSROOT
        if not (sysroot / "lib/wasm32-wasip1/noeh/libc++abi.a").is_file():
            raise SystemExit("Missing WASI target library")
        if args.test_hacl_alloc:
            work = Path(stage)
            test_hacl_alloc(work, hacl_dist(work, archive), sdk, sysroot=sysroot)
            return
        for kind in kinds:
            with tempfile.TemporaryDirectory(dir=BUILD) as tmp:
                build(Path(tmp), lean, vir, sdk, jobs, kind, sysroot=sysroot, hacl=archive,
                      compare=compare, measure_only=args.measure_hacl_pairs, benchmark=bool(benchmark),
                      profile_tally=args.profile_tally, tally_ballots=args.tally_ballots,
                      keep_link_map=args.keep_link_map, device_pair=args.draft_device_pair)


if __name__ == "__main__":
    main()
