#!/usr/bin/env python3
"""Build the browser reactor from the pinned Lean compiler's C output."""

import argparse
import fcntl
import hashlib
import io
import os
import platform
import re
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
    files = {}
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
    """Fetch the pinned source for browser parity tests, or use a local archive."""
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
    return work / prefix


def test_hacl_alloc(work, dist, sdk=None, wide=False):
    """Inject failures in a separate executable, never the benchmark itself."""
    portable = dist / "portable-gcc-compatible"
    flags = [os.environ.get("CC", "cc")] if not sdk else [
        sdk / "bin/clang", "--target=wasm32-wasip1", "-D__USE_SYSTEM_ENDIAN_H__"]
    flags += ["-std=c11", "-O2", "-D_DEFAULT_SOURCE", f"-I{portable}",
              f"-I{dist}/karamel/include", f"-I{dist}/karamel/krmllib/dist/minimal"]
    if wide:
        flags.append("-DSAFEVOTE_HACL_64")
    source = "Hacl_Bignum4096.c" if wide else "Hacl_Bignum4096_32.c"
    obj = work / "alloc-context.o"
    run(*flags, "-include", SRC / "hacl-alloc.h", "-Dmalloc=probe_malloc", "-Dcalloc=probe_calloc",
        "-c", portable / source, "-o", obj)
    command = [*flags, obj, SRC / "test-hacl-alloc.c", portable / "Hacl_Bignum.c"]
    if sdk:
        module = work / "alloc.wasm"
        run(*command, "-mexec-model=reactor", "-Wl,--export=probe,--export=allocations", "-o", module)
        run("node", "wasm/test-hacl-alloc.ts", module)
    else:
        probe = work / "alloc"
        run(*command, "-o", probe)
        run(probe, "0")
        for fail in range(1, 4):
            result = subprocess.run([probe, str(fail)], cwd=work)
            if result.returncode not in (-signal.SIGILL, -signal.SIGTRAP):
                raise SystemExit(f"HACL* allocation {fail} did not trap")
        print("Native HACL* context passed and all three allocation failures trapped.", flush=True)


def build(work, lean, vir, sdk, jobs, gmp=None, profile=False, contests=None, cbor=False,
          hacl=None, hacl_public=False, format2=False, fixed=False, trials=1, device=False, profile_tally=False, tally_ballots=None, draft=False, hacl_parity=None,
          compare_portable=False, hacl_web=False):
    if hacl_web and (not hacl or any((profile, gmp, fixed, hacl_public, cbor, format2, draft,
                                       device, contests, profile_tally, hacl_parity, compare_portable))):
        raise SystemExit("HACL* rehearsal requires the dedicated browser configuration")
    if draft and (gmp or hacl or cbor or format2 or profile or profile_tally or fixed):
        raise SystemExit("Private drafts require a separate portable reactor")
    if hacl_public and not hacl:
        raise SystemExit("Public power comparison needs HACL*")
    if hacl and (gmp or cbor or format2):
        raise SystemExit("HACL* cannot be combined with GMP, CBOR or the standard format 2 module")
    if hacl_parity:
        # Enter only after the normal production / benchmark exclusions.
        # Neither ordinary reactor will accept an alternate arithmetic backend.
        kind, archive = hacl_parity
        if kind not in ("draft", "format2") or not archive or any((
                gmp, profile, contests, cbor, hacl, hacl_public, format2, fixed, trials != 1,
                device, profile_tally, tally_ballots, draft)):
            raise SystemExit("HACL* parity requires its own disposable reactor")
        draft, format2 = kind == "draft", kind == "format2"
        hacl, hacl_public = archive, True
    dist = hacl_dist(work, hacl) if hacl else None
    if draft:
        run("lake", "build", "SafeVote.Format2.PrivateDraft")
        modules, driver = ["BrowserDraft"], "draft.c"
        target, exports = work / "draft.wasm", ["draft_present", "draft_refresh", "draft_reissue", "draft_begin", "draft_select", "draft_finish", "draft_cancel", "draft_size"]
    elif format2:
        run("lake", "build", "SafeVote.Format2.Recorded", "SafeVote.Format2.TallyReport", "SafeVote.Format2.Disposition", "SafeVote.Format2.DefinitionReport", "SafeVote.Format2.AdmissionReport", "SafeVote.Format2.AmendedCanvass", "SafeVote.Format2.AmendedTally", "SafeVote.Format2.AmendedAgreement", "SafeVote.Format2.AgreementReport", "SafeVote.Format2.Review")
        modules, driver = ["BrowserFormat2"], "format2.c"
        target, exports = work / "format2.wasm", ["check_cbor", "verify_proof", "verify_checkpoint", "verify_receipt", "verify_recorded", "verify_extension", "verify_tally", "verify_disposition", "verify_agreement", "verify_definition", "verify_amended_ballot", "verify_admissions", "verify_amended_canvass", "verify_amended_tally", "verify_amended_agreement", "verify_agreement_report", "verify_amended_agreement_report", "verify_review"]
    elif cbor:
        modules, driver = ["BrowserCbor"], "cbor.c"
        target, exports = work / "cbor.wasm", ["cbor_line", "log_line"]
        run("lake", "build", "SafeVote.Cbor.Tool", "SafeVote.Log.Command", "safevote-diagnostics")
    else:
        modules, driver = ["BrowserRecount", "BrowserSeal"], "driver.c"
        target = work / "safevote.wasm"
        exports = ["stream_start", "stream_feed", "stream_finish", "seal", "check_body", "challenge"]
        run("lake", "build", "SafeVote.Box.Stream", "SafeVote.Box.Seal")
    if fixed:
        run("lake", "build", "SafeVote.Box.FixedBase")
    # Only disposable comparisons need native CLI fixtures. The Format 2
    # parity suite also runs the CBOR and log batch corpora.
    if format2 and hacl_parity:
        run("lake", "build", "safevote", "safevote-diagnostics")
    elif profile_tally:
        run("lake", "build", "safevote")
    elif profile or fixed or gmp or (dist and not hacl_web and not hacl_parity):
        run("lake", "build", "safevote-reference")
    adapters = []
    for module in modules:
        adapter = work / (module + ".c")
        folder = Path("wasm/experiments" if fixed and module == "BrowserSeal" else "wasm")
        run("lake", "env", "lean", "-R", folder, "-c", adapter, folder / f"{module}.lean")
        adapters.append(adapter)

    inc = work / "include"
    (inc / "lean").mkdir(parents=True)
    prefix = Path(output("lake", "env", "lean", "--print-prefix"))
    shutil.copyfile(prefix / "include/lean/version.h", inc / "lean/version.h")
    # The host version header describes the compiler. Give only the portable
    # reactor the WASI target recognized by PublicProof.selected. The optional
    # GMP and all-power HACL* benchmarks keep the host selection to measure
    # two standalone powers per product and one per subgroup check.
    config = "#pragma once\n#include <lean/version.h>\n#define LEAN_IS_STAGE0 0\n"
    if not gmp and not hacl_public:
        config += '#undef LEAN_PLATFORM_TARGET\n#define LEAN_PLATFORM_TARGET "wasm32-wasip1"\n'
    (inc / "lean/config.h").write_text(config)
    (inc / "githash.h").write_text(f'#define LEAN_GITHASH "{LEAN}"\n')
    runtime = lean / "src/runtime"
    shim = vir / "wasm/upstream_shim/runtime"
    sources = [runtime / (name + ".cpp") for name in RUNTIME]
    sources += [shim / "once.cpp", SRC / driver, SRC / "host.cpp", shim / "io_stubs.cpp"]
    if profile:
        sources.append(SRC / "profile.c")
        if not gmp:
            sources.append(SRC / "profile-mpn.cpp")
    if dist:
        portable = dist / "portable-gcc-compatible"
        sources += [SRC / "benchmark-hacl.c", portable / "Hacl_Bignum.c",
                    portable / "Hacl_Bignum4096_32.c"]
    generated = dependencies(lean / "stage0/stdlib", adapters)
    sources += generated
    generated_paths = set(generated)
    print(f"Compiling {len(sources)} files with {jobs} workers", flush=True)
    flags = [
        "--target=wasm32-wasip1", "-DNDEBUG", "-DLEAN_BUILD_TYPE=Release",
        "-DLEAN_DEFAULT_INTERPRETER_PREFER_NATIVE=false",
        f"-I{inc}", f"-I{lean}/src/include", f"-I{lean}/src",
        "-ffunction-sections", "-fdata-sections", "-O2",
        f"-ffile-prefix-map={ROOT}=.", f"-ffile-prefix-map={work}=generated",
        f"-ffile-prefix-map={lean}=lean4", f"-ffile-prefix-map={vir}=lean-vir",
        f"-ffile-prefix-map={sdk}=wasi-sdk",
    ]

    def compile_one(item):
        index, source = item
        obj = work / f"{index}.o"
        cpp = source.suffix == ".cpp"
        compiler = sdk / "bin" / ("clang++" if cpp else "clang")
        extra = ["-std=c++20" if cpp else "-std=c11"]
        if dist and (source.parent == portable or source.name == "benchmark-hacl.c"):
            extra.extend(["-D__USE_SYSTEM_ENDIAN_H__", "-D_DEFAULT_SOURCE", f"-I{portable}",
                          f"-I{dist}/karamel/include", f"-I{dist}/karamel/krmllib/dist/minimal"])
        if dist and source.parent == portable:
            extra.extend(["-include", str(SRC / "hacl-alloc.h")])
        if dist and profile and source.name in ("profile.c", "benchmark-hacl.c"):
            extra.append("-DSAFEVOTE_PROFILE_HACL")
        if fixed and profile and source.name == "FixedBase.c":
            # Count only products from the experimental tables. Other callers
            # of the same reducer are already timed by the public probes.
            extra.append("-Dlp_safevote___private_SafeVote_Box_Joint_0__SafeVote_Box_PublicProof_fastMul=profile_fixed_mul")
        if fixed and profile and source.name == "profile.c":
            extra.append("-DSAFEVOTE_PROFILE_FIXED")
        if cpp and gmp:
            extra.extend(["-DLEAN_USE_GMP", f"-I{gmp}", f"-ffile-prefix-map={gmp}=gmp"])
        if profile and not gmp and source.name == "mpz.cpp":
            extra.extend(["-Dmpn_mul=profile_mul", "-Dmpn_div=profile_div"])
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
        objects = list(pool.map(compile_one, enumerate(sources)))
    if gmp:
        objects.extend([gmp / ".libs/libgmp.a", "-lwasi-emulated-signal"])
    if profile or dist:
        objects.append("-Wl,--wrap=lean_nat_powmod")
    if profile:
        objects.extend(["-Wl,--wrap=lp_safevote_SafeVote_Box_PublicProof_joint",
                        "-Wl,--wrap=lp_safevote_SafeVote_Box_PublicProof_subgroupPower",
                        "-Wl,--wrap=lp_safevote_SafeVote_Box_PublicProof_Comb_checkWith",
                        "-Wl,--wrap=lp_safevote_SafeVote_Box_PublicProof_Comb_keyTable",
                        "-Wl,--wrap=lp_safevote_SafeVote_Box_fromTrust"])
    run(sdk / "bin/clang++", "--target=wasm32-wasip1", "-mexec-model=reactor", *objects,
        "-Wl,--export=start", *(f"-Wl,--export={name}" for name in exports),
        "-Wl,--export=malloc,--export=free,--max-memory=268435456",
        "-Wl,--gc-sections,-z,stack-size=8388608",
        "-Wl,--strip-debug" if profile_tally else "-Wl,--strip-all", "-o", target)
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
    if dist and not profile and not contests:
        # Keep the parity module byte-identical to the one used for timings.
        probe = work / "edges.wasm"
        run(sdk / "bin/clang++", "--target=wasm32-wasip1", "-mexec-model=reactor", *objects,
            compile_one(("edges", SRC / "test-hacl.c")), "-Wl,--export=start,--export=hacl_edge",
            "-Wl,--max-memory=268435456,--gc-sections,--strip-all,-z,stack-size=8388608", "-o", probe)
        run("node", "wasm/test-hacl.ts", probe)
        test_hacl_alloc(work, dist, sdk)
    if hacl_parity:
        # Reuse the actual offline browser suites. Hand each test the exact
        # module on stdin, never install it or give it to a web packager.
        print(f"Disposable HACL* {kind} parity", hashlib.sha256(target.read_bytes()).hexdigest(), flush=True)
        for engine in ("chromium", "webkit"):
            with target.open("rb") as binary:
                subprocess.run(["node", f"wasm/test-{kind}.ts", "--benchmark-hacl"], cwd=ROOT,
                               stdin=binary, check=True, env={**os.environ, "SV_ENGINE": engine})
        return
    if cbor:
        print("Disposable CBOR and log module", hashlib.sha256(target.read_bytes()).hexdigest(), flush=True)
        for engine in ("chromium", "webkit"):
            subprocess.run(["node", "wasm/test-cbor.ts", target], cwd=ROOT, check=True,
                           env={**os.environ, "SV_ENGINE": engine})
        return
    if profile:
        # Use a fresh, non-shippable reactor and only the fixed synthetic fixtures.
        print("Disposable profile module", hashlib.sha256(target.read_bytes()).hexdigest(), flush=True)
        backend = "fixed" if fixed else "gmp" if gmp else "portable"
        if dist:
            backend = "hacl-public" if hacl_public else "hacl"
        run("node", "wasm/profile.ts", target, backend)
        return
    if gmp or (dist and not hacl_web) or fixed:
        # Local measurements only. Keep experimental modules separate from the
        # portable and HACL* parity builds.
        if fixed:
            label = "Lean fixed bases"
        elif dist:
            label = "HACL* all powers" if hacl_public else "HACL*"
        else:
            label = "GMP"
        print(f"Local {label} benchmark", hashlib.sha256(target.read_bytes()).hexdigest(), flush=True)
        if device:
            digest = hashlib.sha256(target.read_bytes()).hexdigest()
            for count in ("2", "16"):
                run("node", "wasm/benchmark-seal.ts", "--device", "--module", target,
                    "--fixed-device", digest, "--contests", count)
                for engine in ("chromium", "webkit"):
                    subprocess.run(["node", "wasm/test-device.ts", "seal-fixed", count, digest],
                                   cwd=ROOT, check=True, env={**os.environ, "SV_ENGINE": engine})
            return
        for count in contests or [None]:
            for engine in ("chromium", "webkit"):
                command = (["node", "wasm/benchmark-seal.ts", "--module", target,
                            "--contests", str(count), "--trials", str(trials)] if count else
                           ["node", "wasm/test-browser.ts", target])
                if compare_portable:
                    command.append("--compare-portable")
                subprocess.run(command, cwd=ROOT, check=True,
                               env={**os.environ, "SV_ENGINE": engine})
        return
    destination = ROOT / "build/wasm-hacl" if hacl_web else BUILD
    destination.mkdir(parents=True, exist_ok=True)
    if hacl_web:
        shutil.copyfile(dist / "LICENSE.txt", destination / "HACL-LICENSE")
        (destination / "KaRaMeL-NOTICE").write_text(
            "KaRaMeL headers. Copyright (c) INRIA and Microsoft Corporation. "
            "All rights reserved. Licensed under the Apache 2.0 and MIT Licenses.\n")
    for source, name in [
        (ROOT / "LICENSE", "SafeVote-LICENSE"),
        (ROOT / "third_party/lean4-hash/LICENSE", "lean4-hash-LICENSE"),
        (lean / "LICENSE", "Lean-LICENSE"), (lean / "LICENSES", "Lean-LICENSES"),
        (vir / "LICENSE", "VIR-LICENSE"), (vir / "NOTICE", "VIR-NOTICE"),
    ]:
        shutil.copyfile(source, destination / name)
    artifact = destination / target.name
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    target.replace(artifact)
    if hacl_web:
        (destination / "safevote.wasm.sha256").write_text(digest + "\n")
    print(artifact, digest)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fetch", action="store_true", help="download missing pinned inputs")
    backend = parser.add_mutually_exclusive_group()
    backend.add_argument("--benchmark-gmp", type=Path, metavar="BUILD_DIR",
                        help="test a local WASI GMP build in both browsers, then discard the module")
    backend.add_argument("--hacl-web", action="store_true",
                         help="build the sv-box-1 HACL* reactor for browser parity tests")
    backend.add_argument("--benchmark-hacl", type=Path, metavar="ARCHIVE",
                        help="test the pinned HACL* tar.gz locally and discard the module")
    for name in ("draft", "format2"):
        backend.add_argument(f"--benchmark-hacl-{name}", type=Path, metavar="ARCHIVE",
                             help=f"check the disposable all-power HACL* {name} module in both browsers")
    backend.add_argument("--benchmark-fixed", action="store_true",
                         help="use the proved Lean fixed-base powers on synthetic ballots, then discard")
    parser.add_argument("--device", action="store_true",
                        help="build and check two offline synthetic fixed-base test pages")
    parser.add_argument("--hacl-public", action="store_true",
                        help="also route public products and subgroup checks through HACL*")
    parser.add_argument("--profile", action="store_true",
                        help="profile synthetic cases locally and discard the instrumented reactor")
    parser.add_argument("--benchmark-contests", type=int, choices=range(1, 17), metavar="N", action="append",
                        help="time an N-contest ballot on the selected backend in each browser (repeatable)")
    parser.add_argument("--benchmark-trials", type=int, choices=range(1, 21), metavar="N",
                        help="run 1 to 20 alternating pairs per --benchmark-contests and browser (default: 1)")
    parser.add_argument("--tally-ballots", type=int, metavar="N", action="append",
                        help="profile 1–64 synthetic signed ballots with --profile-tally (repeatable)")
    reactor = parser.add_mutually_exclusive_group()
    reactor.add_argument("--profile-tally", action="store_true",
                         help="sample the signed synthetic SVT1 recount in local V8 and discard the module")
    reactor.add_argument("--draft", action="store_true",
                         help="build the isolated test-only private draft reactor")
    reactor.add_argument("--format2", action="store_true",
                         help="build the separate experimental binary format 2 verifier")
    reactor.add_argument("--test-cbor", action="store_true",
                        help="test the format 2 encoding and log vectors offline in both browsers, then discard the module")
    parser.add_argument("--compare-portable", action="store_true",
                        help="alternate synthetic sealing trials against the portable Wasm reactor")
    args = parser.parse_args()
    if args.hacl_web and any((args.test_cbor, args.format2, args.draft, args.profile,
                              args.profile_tally, args.tally_ballots, args.device, args.hacl_public,
                              args.benchmark_contests, args.benchmark_trials, args.compare_portable)):
        parser.error("--hacl-web cannot be combined with other builds or measurements")
    if args.compare_portable and not args.benchmark_contests:
        parser.error("--compare-portable requires --benchmark-contests")
    parity = None
    if args.benchmark_hacl_draft or args.benchmark_hacl_format2:
        if any((args.test_cbor, args.format2, args.draft, args.profile, args.profile_tally,
                args.tally_ballots, args.device, args.hacl_public, args.benchmark_contests,
                args.benchmark_trials)):
            parser.error("HACL* draft and format2 parity cannot be combined with other experiments or builds")
        parity = (("draft", args.benchmark_hacl_draft) if args.benchmark_hacl_draft
                  else ("format2", args.benchmark_hacl_format2))
    if args.tally_ballots and (not args.profile_tally or len(args.tally_ballots) > 8 or
                               any(n < 1 or n > 64 for n in args.tally_ballots)):
        parser.error("--tally-ballots needs --profile-tally and up to eight sizes between 1 and 64")
    if args.profile_tally:
        args.format2 = True
    if args.device and (not args.benchmark_fixed or args.profile or args.benchmark_contests):
        parser.error("--device requires --benchmark-fixed without --profile or --benchmark-contests")
    if args.hacl_public and not args.benchmark_hacl:
        parser.error("--hacl-public requires --benchmark-hacl")
    benchmark = args.benchmark_gmp or args.benchmark_hacl or args.benchmark_fixed
    if (args.test_cbor or args.format2 or args.draft) and (args.profile or benchmark or args.benchmark_contests):
        parser.error("the format 2 reactors cannot be combined with benchmarks")
    if args.benchmark_contests and (args.profile or not benchmark):
        parser.error("--benchmark-contests requires an arithmetic benchmark without --profile")
    if args.benchmark_trials is not None and not args.benchmark_contests:
        parser.error("--benchmark-trials requires --benchmark-contests")
    gmp = args.benchmark_gmp.resolve() if args.benchmark_gmp else None
    if gmp and not all((gmp / f).is_file() for f in ["gmp.h", ".libs/libgmp.a"]):
        raise SystemExit("Expected a local WASI GMP build containing gmp.h and .libs/libgmp.a")
    if LEAN not in output("lake", "env", "lean", "--version"):
        raise SystemExit(f"Use Lean at {LEAN}, as pinned in lean-toolchain")
    jobs = int(os.environ.get("WASM_JOBS", min(10, os.cpu_count() or 1)))
    if jobs < 1:
        raise SystemExit("WASM_JOBS must be positive")
    DEPS.mkdir(parents=True, exist_ok=True)
    # Parallel make targets share downloads, never partially populated inputs.
    with (DEPS / ".fetch.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        archive = hacl_archive(args.fetch) if args.hacl_web else args.benchmark_hacl
        lean = checkout("lean4", LEAN, "LEAN4_SRC", args.fetch)
        vir = checkout("lean-vir", VIR, "LEAN_VIR_SRC", args.fetch)
        sdk = sdk_path(args.fetch)
    BUILD.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=BUILD) as tmp:
        build(Path(tmp), lean, vir, sdk, jobs, gmp, args.profile,
              args.benchmark_contests, args.test_cbor, archive, args.hacl_public, args.format2,
              args.benchmark_fixed, trials=args.benchmark_trials or 1, device=args.device,
              profile_tally=args.profile_tally, tally_ballots=args.tally_ballots, draft=args.draft,
              hacl_parity=parity, compare_portable=args.compare_portable, hacl_web=args.hacl_web)


if __name__ == "__main__":
    main()
