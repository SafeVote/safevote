#!/usr/bin/env python3
"""Cross-compile the shared native draft and time a synthetic Swift replay.

On an Apple Silicon Mac with Xcode, Node and the pinned Lean and lean-vir
source checkouts used by wasm/build.py (LEAN4_SRC and LEAN_VIR_SRC):

    python3 scripts/benchmark-ios-draft.py --build-only
    xcrun simctl list devices available
    python3 scripts/benchmark-ios-draft.py --simulator BOOTED_SIMULATOR_UDID
    python3 scripts/benchmark-ios-draft.py --simulator BOOTED_SIMULATOR_UDID --compare-hacl
    python3 scripts/benchmark-ios-draft.py --simulator BOOTED_SIMULATOR_UDID --compare-all
    python3 scripts/benchmark-ios-draft.py --simulator BOOTED_SIMULATOR_UDID --check-swift-cleanup

Use --standalone with a specific simulator UDID for an unbooted runtime
where supported. SIMCTL may name an existing matching simctl executable.
The signed simulator binary and link map are in build/ios-draft-benchmark.
The first present includes initialization. Three more trials use the same
process. Finish checks a pre-existing signature. Only after all checks pass
does stdout include ordered timings in nanoseconds.

--compare-hacl needs the same pinned HACL archive as wasm/build.py. The
paired run alternates first place across four pairs, keeping both processes
alive. Only private Scalar256 powers change. Both programs keep Lean portable
integer arithmetic for verification. --compare-all adds a third process
using that same private adapter plus HACL* for Profile.Crypto group powers.
It rotates the order so each warm process goes first, second and third once.
Both comparisons use the same signed fixture and check dispatch counts.
--check-cleanup runs the mixed build alone with the serial scratch probe.
--check-swift-cleanup runs the host fixture's four native ownership cases
on the simulator with the same C observer. Neither diagnostic reports
timings or keeps the instrumented image.
No GMP, app installation, voter keys, device signing or physical phone
measurement.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile
from threading import Timer
import uuid

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "wasm"))
import build as core  # noqa: E402
from native_hacl import SCALAR, scalar_objects  # noqa: E402

TARGET = "arm64-apple-ios16.0-simulator"


def hacl_objects(work, dist, cc, flags, sources, objects, include_public):
    mixed, common = scalar_objects(work, dist, cc, flags, objects, sources.index(SCALAR))
    if not include_public:
        return mixed, None

    # Keep the exact mixed private objects and their independent counters.
    # Only Profile.Crypto calls the second adapter. It delegates other moduli
    # (in particular RSA signature verification) to the ordinary runtime.
    full = mixed.copy()
    crypto = core.IR / "SafeVote/Profile/Crypto.c"
    public = work / "public.o"
    core.run(cc, *flags, "-std=c11", "-Dlean_nat_powmod=sv_hacl_powmod",
             "-c", crypto, "-o", public)
    full[sources.index(crypto)] = public
    group = work / "group.o"
    core.run(*common, "-DSAFEVOTE_NATIVE_HACL", "-c", core.SRC / "benchmark-hacl.c", "-o", group)
    return mixed, [*full, group]


def executables(work, jobs, compare, include_public, *, cleanup=False, swift_cleanup=False):
    lean = core.checkout("lean4", core.LEAN, "LEAN4_SRC", False)
    vir = core.checkout("lean-vir", core.VIR, "LEAN_VIR_SRC", False)
    if core.output("lean", "--githash") != core.LEAN:
        raise SystemExit("Use the pinned Lean compiler")
    dist = core.hacl_dist(work, core.hacl_archive(False)) if compare or cleanup or swift_cleanup else None
    sdk = core.output("xcrun", "--sdk", "iphonesimulator", "--show-sdk-path")
    prefix = Path(core.output("lean", "--print-prefix"))
    roots = core.output("lake", "env", "lean", "--run", "scripts/check-format2-imports.lean",
                        "--native-roots").splitlines()
    subprocess.run(["lake", "build", *roots], check=True, cwd=ROOT, stdout=sys.stderr)
    inc = work / "include"
    (inc / "lean").mkdir(parents=True)
    shutil.copyfile(prefix / "include/lean/version.h", inc / "lean/version.h")
    (inc / "lean/config.h").write_text(
        "#pragma once\n#include <lean/version.h>\n#define LEAN_IS_STAGE0 0\n"
        f'#undef LEAN_PLATFORM_TARGET\n#define LEAN_PLATFORM_TARGET "{TARGET}"\n')
    (inc / "githash.h").write_text(f'#define LEAN_GITHASH "{core.LEAN}"\n')
    # Follow the actual C bridge's initialization calls, including PrivateDraft.
    generated = core.dependencies(lean / "stage0/stdlib", [ROOT / "native/safevote.c"])
    runtime = lean / "src/runtime"
    modules = core.RUNTIME + ["thread", "interrupt", "stackinfo"]
    sources = [runtime / (name + ".cpp") for name in modules]
    sources += [vir / "wasm/upstream_shim/runtime/io_stubs.cpp", ROOT / "tests/clients/ios-runtime.cpp"]
    sources += generated
    flags = ["-target", TARGET, "-isysroot", sdk, "-DNDEBUG", "-DLEAN_BUILD_TYPE=Release",
             "-DLEAN_DEFAULT_INTERPRETER_PREFER_NATIVE=false", "-O2",
             f"-I{inc}", f"-I{lean}/src/include", f"-I{lean}/src"]
    cc = core.output("xcrun", "--find", "clang")
    cxx = core.output("xcrun", "--find", "clang++")

    def compile_one(item):
        i, src = item
        obj = work / f"{i}.o"
        cpp = src.suffix == ".cpp"
        extra = ["-std=c++20" if cpp else "-std=c11"]
        if swift_cleanup and src == ROOT / "native/safevote.c":
            # Keep the same dependency closure. The observer includes this bridge.
            src = ROOT / "tests/clients/swift-cleanup.c"
            extra.extend(["-I", "native"])
        if src.name == "io_stubs.cpp":
            # Init.System.IO already defines this function on Lean 4.36.
            extra.append("-Dlean_io_eprintln=vir_unused_eprintln")
        if ROOT not in src.parents or core.IR in src.parents:
            extra.append("-w")
        core.run(cxx if cpp else cc, *flags, *extra, "-c", src, "-o", obj)
        return obj

    print(f"Compiling {len(sources)} files for {TARGET}", file=sys.stderr)
    with ThreadPoolExecutor(max_workers=jobs) as pool:
        objects = list(pool.map(compile_one, enumerate(sources)))
    def link(name, inputs):
        program = work / name
        driver = ["tests/clients/SwiftDraftBenchmark.swift"]
        if swift_cleanup:
            driver = ["-D", "CHECK_SWIFT_CLEANUP", "-D", "CHECK_ONLY_RELEASES",
                      "-import-objc-header", "tests/clients/swift-cleanup.h",
                      "tests/clients/SwiftDraftTest.swift"]
        core.run("xcrun", "--sdk", "iphonesimulator", "swiftc", "-O", "-target", TARGET,
                 "-module-name", "DraftBenchmark", "-sdk", sdk, "-I", "native",
                 "clients/swift/SafeVote.swift", "clients/swift/TestDraft.swift",
                 *driver, *inputs, "-lc++",
                 "-Xlinker", "-dead_strip", "-Xlinker", "-map", "-Xlinker", program.with_suffix(".map"),
                 "-o", program)
        core.run("codesign", "--force", "--sign", "-", program)
        return program

    if swift_cleanup:
        mixed, _ = scalar_objects(work, dist, cc, flags, objects, sources.index(SCALAR))
        return {"swift64": link("DraftBenchmarkSwiftCleanup", mixed)}
    if cleanup:
        observed, _ = scalar_objects(work, dist, cc, flags, objects, sources.index(SCALAR), cleanup=True)
        return {"cleanup64": link("DraftBenchmarkObserved", observed)}
    programs = {"portable": link("DraftBenchmark", objects)}
    if dist:
        mixed, full = hacl_objects(work, dist, cc, flags, sources, objects, include_public)
        programs["mixed64"] = link("DraftBenchmarkHACL", mixed)
        if full:
            programs["full64"] = link("DraftBenchmarkFullHACL", full)
        for name, content in core.notices(lean, vir, dist).items():
            (work / name).write_bytes(content)
    return programs


def simulator(udid, standalone):
    # Newer Xcode wrappers may otherwise launch component setup automatically.
    if "SIMCTL" not in os.environ:
        core.run("xcodebuild", "-checkFirstLaunchStatus")
    simctl = os.environ.get("SIMCTL") or core.output("xcrun", "--find", "simctl")
    devices = json.loads(core.output(simctl, "list", "devices", "available", "--json"))["devices"]
    ios = [runtime for runtime, rows in devices.items()
           if runtime.startswith("com.apple.CoreSimulator.SimRuntime.iOS-")
           and any(row["udid"] == udid and (standalone or row["state"] == "Booted")
                   for row in rows)]
    if len(ios) != 1:
        raise SystemExit("Select one available iOS simulator. Boot it first or use --standalone.")
    return ios[0], [simctl, "spawn", *(["--standalone"] if standalone else []), udid]


def replay(programs, command):
    if "swift64" in programs:
        fixture = subprocess.check_output(["node", "tests/clients/draft-packet.ts"], cwd=ROOT)
        child = subprocess.run([*command, programs["swift64"]], input=fixture, capture_output=True,
                               cwd=ROOT, timeout=600)
        # Three owners and one failed reply allocation all prepare the same review.
        if (child.returncode or child.stdout != b"Swift cleanup checked\n" or
                child.stderr != b"SafeVote scalar calls: power=12 powerProduct=60\n"):
            raise SystemExit("Swift cleanup checks or power counts failed")
        return {"swiftCleanup": True, "callsIncludingControls": {"power": 12, "powerProduct": 60}}
    # Generate once. Each process receives the exact same synthetic bytes
    # by anonymous pipe. A single one-byte command starts each timed trial.
    fixture = subprocess.check_output(["node", "tests/clients/draft-benchmark.ts"], cwd=ROOT)
    rounds = []
    with ExitStack() as stack:
        children = {}
        for name, program in programs.items():
            child = stack.enter_context(subprocess.Popen(
                [*command, program], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                stderr=subprocess.PIPE, cwd=ROOT))
            stack.callback(child.kill)
            timer = Timer(600, child.kill)
            timer.start()
            stack.callback(timer.cancel)
            child.stdin.write(fixture)
            child.stdin.flush()
            children[name] = child

        names = list(children)
        for i in range(4):
            trials = []
            first = i % len(names)
            for name in names[first:] + names[:first]:
                child = children[name]
                child.stdin.write(bytes([i + 1]))
                child.stdin.flush()
                trial = json.loads(child.stdout.readline(512))
                if (not isinstance(trial, dict) or set(trial) != {"present", "select", "finish"} or
                        any(type(v) is not int or v <= 0 for v in trial.values())):
                    raise SystemExit("Invalid simulator timing report")
                trials.append({"backend": name, "ns": trial})
            rounds.append(trials)

        # Four selects and one cancelled review each use 3 single powers and
        # 15 products. Exit handlers run in reverse adapter initialization order.
        scalars = b"SafeVote scalar calls: power=15 powerProduct=75\n"
        # A separate counter probe saw one extra call on the first present,
        # then 81 present, 111 select and 139 finish calls per trial, plus
        # 192 in the controls. The timed build checks only their total.
        groups = 1 + 4 * (81 + 111 + 139) + 192
        # A product clears two powers, then the multiply and reduction.
        clears = 15 + 75 * 4
        checked = 15 * (32 + 2 * 512) + 75 * (64 + 6 * 512)
        expected = {
            "cleanup64": f"Checked {checked} cleared bytes and {clears} stack clears\n".encode() + scalars,
            "portable": b"",
            "mixed64": scalars,
            "full64": scalars + f"HACL* group powers: {groups}\n".encode(),
        }
        for name, child in children.items():
            extra, trace = child.communicate(input=b"\x05")
            if child.returncode or extra or trace != expected[name]:
                raise SystemExit(f"{name}: simulator checks or power counts failed")
    if "cleanup64" in children:
        return {"checkedAdapterBytes": checked, "stackClears": clears,
                "callsIncludingControls": {"power": 15, "powerProduct": 75}}
    if len(children) == 1:
        return {"trialsNs": [row[0]["ns"] for row in rounds]}
    calls = {"power": 15, "powerProduct": 75}
    if "full64" in children:
        return {"rounds": rounds, "mixed64CallsIncludingControls": calls,
                "full64CallsIncludingControls": {**calls, "groupPowers": groups}}
    return {"pairs": rounds, "mixed64CallsIncludingControls": calls}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--build-only", action="store_true")
    action.add_argument("--simulator", type=uuid.UUID, metavar="UDID")
    parser.add_argument("--standalone", action="store_true",
                        help="Use simctl's standalone mode without booting the simulator")
    comparison = parser.add_mutually_exclusive_group()
    comparison.add_argument("--compare-hacl", action="store_true",
                            help="Compare portable Lean with 64-bit HACL* scalar operations")
    comparison.add_argument("--compare-all", action="store_true",
                            help="Also compare 64-bit HACL* for public group powers")
    comparison.add_argument("--check-cleanup", action="store_true",
                            help="Check the private adapter's live buffers and stack clears")
    comparison.add_argument("--check-swift-cleanup", action="store_true",
                            help="Observe native reply ownership through the Swift binding")
    parser.add_argument("--jobs", type=int, choices=range(1, 9), default=3)
    args = parser.parse_args()
    if args.standalone and args.build_only:
        parser.error("--standalone needs --simulator")
    if args.check_swift_cleanup and args.build_only:
        parser.error("--check-swift-cleanup needs --simulator")
    if args.check_cleanup and args.build_only:
        parser.error("--check-cleanup needs --simulator")
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        parser.error("Use an Apple Silicon Mac with Xcode")
    if args.simulator:
        runtime, command = simulator(str(args.simulator).upper(), args.standalone)
    out = ROOT / "build/ios-draft-benchmark"
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        work = Path(tmp)
        compare = args.compare_hacl or args.compare_all
        programs = executables(work, args.jobs, compare, args.compare_all, cleanup=args.check_cleanup,
                               swift_cleanup=args.check_swift_cleanup)
        if args.check_cleanup or args.check_swift_cleanup:
            image = programs["swift64" if args.check_swift_cleanup else "cleanup64"]
            print(json.dumps({
                "target": TARGET, "runtime": runtime, "standalone": args.standalone,
                "sdk": core.output("xcrun", "--sdk", "iphonesimulator", "--show-sdk-version"),
                "observed64Sha256": hashlib.sha256(image.read_bytes()).hexdigest(),
                "haclSourceSha256": core.HACL_SHA256, **replay(programs, command),
            }))
            return
        report = {
            "target": TARGET,
            "sdk": core.output("xcrun", "--sdk", "iphonesimulator", "--show-sdk-version"),
            "arithmetic": "Lean portable",
            "executableSha256": hashlib.sha256(programs["portable"].read_bytes()).hexdigest(),
        }
        if compare:
            report["mixed64Sha256"] = hashlib.sha256(programs["mixed64"].read_bytes()).hexdigest()
            report["haclSourceSha256"] = core.HACL_SHA256
        if args.compare_all:
            report["full64Sha256"] = hashlib.sha256(programs["full64"].read_bytes()).hexdigest()
        if args.simulator:
            report.update(runtime=runtime, standalone=args.standalone,
                          matched=True, **replay(programs, command))
        for program in programs.values():
            program.with_suffix(".map").replace(out / program.with_suffix(".map").name)
            program.replace(out / program.name)
        if compare:
            for notice in [*work.glob("*-LICENSE*"), *work.glob("*-NOTICE")]:
                notice.replace(out / notice.name)
        print(json.dumps(report))


if __name__ == "__main__":
    main()
