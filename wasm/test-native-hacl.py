"""Compare Lean and the pinned HACL* adapter on synthetic native fixtures only."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import signal
from statistics import median
import subprocess
import sys
import tempfile
from time import perf_counter_ns

from build import (DEPS, IR, LEAN, ROOT, SRC, hacl_archive, hacl_dist, output, run,
                   test_hacl_alloc)


def scalar_edges(work, cc, leanc, injected, libraries):
    probe = work / "scalar-edges"
    run(*cc, "-c", SRC / "test-hacl.c", "-o", work / "edges.o")
    run(*cc, "-pthread", "-c", SRC / "test-hacl-threads.c", "-o", work / "threads.o")
    run(*leanc, "-pthread", "-o", probe, work / "edges.o", work / "threads.o", *injected, *libraries)
    child = subprocess.run([probe], cwd=work, capture_output=True, timeout=60)
    if (child.returncode != 0 or child.stdout != b"43 powers and 8 products agree with Lean\n"
            or child.stderr != b"SafeVote scalar calls: power=43 powerProduct=8\n"):
        raise SystemExit(f"Unexpected scalar probe result: {child}")
    child = subprocess.run([probe, "--threads"], cwd=work, capture_output=True, timeout=60)
    if (child.returncode != 0 or child.stdout
            or child.stderr != b"SafeVote scalar calls: power=8 powerProduct=8\n"):
        raise SystemExit(f"Unexpected concurrent scalar result: {child}")
    print("8 threads agreed with Lean on 8 powers and 8 products at startup", flush=True)
    for case in (11, 12, 13, 54, 55, 56, 57, 58, 59):
        child = subprocess.run([probe, str(case)], cwd=work, capture_output=True, timeout=30)
        if child.returncode not in (-signal.SIGILL, -signal.SIGTRAP):
            raise SystemExit(f"Invalid scalar case {case} did not trap: {child.returncode}")
    print("43 powers and 8 products agree with Lean, 9 invalid shapes trapped", flush=True)


def scalar_cleanup(work, cc, leanc, objects, libraries, portable, bits):
    # Repeat just the serial edges. Inspect live buffers after each wipe,
    # including both factors before reduction. No observer in timing runs.
    probe = work / "scalar-cleanup"
    monitor = work / "monitor.o"
    fixed = work / "fixed.o"
    run(*cc, "-c", SRC / "test-hacl-scratch.c", "-o", monitor)
    rename = [f"-DHacl_Bignum_Karatsuba_bn_karatsuba_{op}_uint{bits}=observe_{op}"
              for op in ("mul", "sqr")]
    run(*cc, "-include", SRC / "hacl-alloc.h", *rename,
        "-c", portable / (objects[1].stem + ".c"), "-o", fixed)
    adapter = work / "observed.o"
    source = (SRC / "benchmark-hacl.c").read_text()
    # A short wipe of the double-width product still gives correct arithmetic.
    short = source.replace("clear_words(wide, 2 * BASE_WORDS);", "clear_words(wide, BASE_WORDS);")
    scratch = (SRC / "hacl-scratch.h").read_text()
    half = scratch.replace("memset(scratch, 0, sizeof(scratch));",
                           "memset(scratch, 0, sizeof(scratch) / 2);")
    small = scratch.replace("scratch[16384]", "scratch[512]")
    for code, header, status in [(source, scratch, 0), (short, scratch, 87),
                                 (source, small, 88), (source, half, 89)]:
        (work / "hacl-scratch.h").write_text(header)
        path = work / "observed.c"
        path.write_text(code)
        run(*cc, f"-I{SRC}", "-DSV_HACL_CHECK_CLEANUP", "-c", path, "-o", adapter)
        run(*leanc, "-pthread", "-o", probe, work / "edges.o", work / "threads.o",
            adapter, monitor, objects[0], fixed, *libraries)
        child = subprocess.run([probe], cwd=work, capture_output=True, timeout=60)
        # Each call clears base and result. Products also clear a second
        # exponent, both full-width factors and a double-width product.
        total = 43 * (32 + 2 * 512) + 8 * (64 + 6 * 512)
        # Each product adds two powers, a multiply and a reduction.
        clears = 43 + 8 * 4
        summary = f"Checked {total} cleared bytes and {clears} stack clears\n".encode()
        if child.returncode != status or (not status and not child.stderr.startswith(summary)):
            raise SystemExit(f"Unexpected scalar cleanup result: {child}")
    print(f"Checked {total} cleared bytes, {clears} stack clears and three failed controls", flush=True)


# The production builder makes all draws before the column proofs. The
# aggregate draw and its proof come last. ABC describe call sites, not data.
CITY = b"AB" * 2 + b"C" * 8 + b"AB" + b"C" * 4
COUNCIL = b"AB" * 12 + b"C" * 48 + b"AB" + b"C" * 10


def caller_objects(work, cc, leanc):
    # Recompile only the callers for the untimed probe. A direct powmod in
    # either module would bypass the scalar wrappers, so leave it undefined.
    guard = work / "routing.o"
    draw = work / "draw.o"
    proof = work / "proof.o"
    run(*cc, "-c", SRC / "test-native-routing.c", "-o", guard)
    scalar = "-Dlp_safevote_SafeVote_Profile_Scalar256_"
    private = [*leanc, "-Dlean_nat_powmod=sv_forbidden_direct_powmod", "-c"]
    run(*private, scalar + "power=sv_draw_alpha", scalar + "powerProduct=sv_draw_beta",
        IR / "SafeVote/Format2/ContestProof.c", "-o", draw)
    run(*private, scalar + "powerProduct=sv_branch_commitment",
        IR / "SafeVote/Format2/ProofAssembly.c", "-o", proof)
    return guard, draw, proof


def check_route(program, args, status, expected, trace):
    child = subprocess.run([program, *args], cwd=ROOT, capture_output=True, timeout=180)
    if (child.returncode, child.stdout, child.stderr) != (status, expected, trace):
        raise SystemExit(f"Unexpected power route for {program.name}")


def contest_routes(work, leanc, source, callers, scalars, libraries, parts):
    # The standalone fixtures have exactly three ordinary public powers.
    crypto = work / "checked-crypto.o"
    run(*leanc, "-Dlean_nat_powmod=sv_checked_public_power", "-c",
        IR / "SafeVote/Profile/Crypto.c", "-o", crypto)
    routed = work / "NativeContest-routed"
    control = work / "NativeContest-control"
    mixed = [work / "scalar.o", *scalars, *libraries]
    run(*leanc, "-o", routed, source, *callers, crypto, *mixed)
    guard, draw, _ = callers
    run(*leanc, "-o", control, source, guard, crypto, *libraries)

    init = b"ordinary inverse\n"
    public = init + b"ordinary fixture key\nordinary membership\n"
    private = b"SafeVote scalar calls: power=3 powerProduct=15\n"
    check_route(routed, ["invalid"], 2, b"", init)
    check_route(routed, ["overvote"], 1, b"refuse invalid-preparation\n", public)
    for mark, encoded in parts.items():
        check_route(routed, [mark], 0, encoded, public + CITY + private)
    # Without the fixed-width callbacks, the first encryption nonce would
    # go through ordinary group power. Stop before evaluating it.
    check_route(control, ["left"], 86, b"", public + b"unexpected ordinary power\n")
    # A control with the original ProofAssembly still reaches HACL* and
    # matches every output byte and total. Only the caller trace differs.
    run(*leanc, "-o", control, source, guard, draw, crypto, *mixed)
    check_route(control, ["left"], 0, parts["left"], public + b"AB" * 3 + private)
    print("NativeContest public powers and private callers matched, "
          "ordinary fallback and missing commitment trace distinguished", flush=True)

    wide = work / "NativeWideContest.c"
    ordinary = work / "council-lean"
    run("lake", "env", "lean", "-c", wide, SRC / "NativeWideContest.lean")
    run(*leanc, "-o", ordinary, wide, *libraries)
    part = subprocess.check_output([ordinary, "seal"], cwd=work, timeout=60)
    if len(part) != 14399:
        raise SystemExit("Unexpected council ballot part size")
    run(*leanc, "-o", routed, wide, *callers, crypto, *mixed)
    check_route(routed, ["seal"], 0, part,
                public + COUNCIL + b"SafeVote scalar calls: power=13 powerProduct=71\n")
    # Fresh mixed process, observing (not replacing) ordinary GMP powers:
    # three setup calls, membership of both coordinates in all 12 columns,
    # then four public powers for each of 24 selection and five limit branches.
    run(*leanc, "-Dlean_nat_powmod=sv_verifier_power", "-c",
        IR / "SafeVote/Profile/Crypto.c", "-o", crypto)
    run(*leanc, "-o", routed, wide, *callers, crypto, *mixed)
    replay = b"P" * (3 + 2 * 12 + 4 * (24 + 5))
    packet = work / "council.part"
    packet.write_bytes(part)
    check_route(routed, ["verify", packet], 0, b"", replay)
    # Flip the last response byte before the trailing empty text array.
    # The driver recomputes the digest so verification reaches the limit proof.
    packet.write_bytes(part[:-2] + bytes([part[-2] ^ 1, part[-1]]))
    check_route(routed, ["verify", packet], 1, b"", replay)
    print("Council: 12 columns, five limit branches, 14399 bytes matched, "
          "143 ordinary powers for valid and altered proofs", flush=True)


def link_verifier(work, injected):
    # Use Lake's shipped verifier for the baseline. The test variant changes
    # only Profile.Crypto and its HACL* dependencies in Lake's exact link.
    binary = ROOT / ".lake/build/bin/safevote"
    (work / "Main-lean").symlink_to(binary)
    inputs = [json.loads(line) for line in binary.with_suffix(".rsp").read_text().splitlines()]
    crypto = IR / "SafeVote/Profile/Crypto.c.o.export"
    matches = [i for i, arg in enumerate(inputs) if ROOT / arg == crypto]
    if len(matches) != 1:
        raise SystemExit("Expected one Profile.Crypto object in the verifier link")
    index = matches[0]
    inputs[index:index + 1] = injected
    env = os.environ.copy()
    if sys.platform == "darwin":
        env["MACOSX_DEPLOYMENT_TARGET"] = "99.0"
    clang = Path(output("lean", "--print-prefix")) / "bin/clang"
    subprocess.run([clang, "-o", work / "Main-hacl", *inputs], cwd=ROOT, env=env, check=True)


def test(work, archive, trials, bits, draft_only, public_trials):
    if LEAN not in output("lake", "env", "lean", "--version"):
        raise SystemExit("Use the pinned Lean toolchain")
    dist = hacl_dist(work, archive)
    test_hacl_alloc(work, dist, wide=bits == 64)
    run("lake", "build", "safevote", "SafeVote:static", "Hash:static")
    portable = dist / "portable-gcc-compatible"
    cc = [os.environ.get("CC", "cc"), "-std=c11", "-O2", "-DNDEBUG", "-D_DEFAULT_SOURCE",
          "-I" + output("lean", "--print-prefix") + "/include", f"-I{portable}",
          f"-I{dist}/karamel/include", f"-I{dist}/karamel/krmllib/dist/minimal"]
    if bits == 64:
        cc.append("-DSAFEVOTE_HACL_64")
    print(f"Testing {bits}-bit HACL* words", flush=True)
    objects = []
    for name in ("Hacl_Bignum", "Hacl_Bignum4096" if bits == 64 else "Hacl_Bignum4096_32"):
        obj = work / (name + ".o")
        run(*cc, "-include", SRC / "hacl-alloc.h", "-c", portable / (name + ".c"), "-o", obj)
        objects.append(obj)
    leanc = ["lake", "env", "leanc", "-O3"]
    if not draft_only:
        # Replace Profile.Crypto only in the original whole-group comparison.
        # Neither the Lake archives nor any installed client is changed.
        run(*cc, "-DSAFEVOTE_NATIVE_HACL", "-c", SRC / "benchmark-hacl.c", "-o", work / "adapter.o")
        run(*leanc, "-Dlean_nat_powmod=sv_hacl_powmod", "-c", IR / "SafeVote/Profile/Crypto.c",
            "-o", work / "crypto.o")
        injected = [work / "crypto.o", work / "adapter.o", *objects]
    libraries = [ROOT / f".lake/build/lib/libsafevote_{name}.a" for name in ("SafeVote", "Hash")]

    scalar_cc = [*cc, "-DSAFEVOTE_NATIVE_HACL", "-DSV_HACL_SCALARS_ONLY=1"]
    run(*scalar_cc, "-c", SRC / "benchmark-hacl.c", "-o", work / "scalar-adapter.o")
    scalars = [work / "scalar-adapter.o", *objects]
    scalar_edges(work, scalar_cc, leanc, scalars, libraries)
    scalar_cleanup(work, scalar_cc, leanc, objects, libraries, portable, bits)
    # Keep the module initializer, but give both original definitions and
    # their boxed thunks unused names. Only the adapter supplies the two direct
    # callbacks. The mixed program links ordinary Profile.Crypto from Lake.
    rename = [f"-Dlp_safevote_SafeVote_Profile_Scalar256_{name}=unused_{name}"
              for name in ("power", "powerProduct", "power___boxed", "powerProduct___boxed")]
    run(*leanc, *rename, "-c", IR / "SafeVote/Profile/ScalarPower.c", "-o", work / "scalar.o")

    callers = caller_objects(work, cc, leanc)

    def compare(label, driver, args, data=b"", status=0, *, scalar_calls=None):
        variant = "mixed" if scalar_calls is not None else "hacl"
        timings = {"lean": [], variant: []}
        reference = None
        counts = set()
        pairs = public_trials if driver == "Main" else trials
        for trial in range(pairs):
            for suffix in ((variant, "lean") if trial % 2 else ("lean", variant)):
                start = perf_counter_ns()
                child = subprocess.run([work / f"{driver}-{suffix}", *args], cwd=ROOT, input=data,
                                       capture_output=True, timeout=180)
                timings[suffix].append((perf_counter_ns() - start) / 1_000_000)
                if child.returncode != status:
                    raise SystemExit(f"{label}-{suffix} exit {child.returncode}, expected {status}")
                if reference is None:
                    reference = child.stdout
                if not reference or reference != child.stdout:
                    raise SystemExit(f"{label} output differs from native Lean")
                if suffix == "mixed":
                    # The adapter registers its exit report on the first dispatch.
                    powers, products = scalar_calls
                    expected = (f"SafeVote scalar calls: power={powers} powerProduct={products}\n".encode()
                                if powers or products else b"")
                    if child.stderr != expected:
                        raise SystemExit(f"{label} expected {scalar_calls} scalar calls, got {child.stderr!r}")
                    counts.add(scalar_calls)
                elif suffix == "hacl":
                    count = re.fullmatch(rb"HACL\* group powers: ([1-9][0-9]*)\n", child.stderr)
                    if not count:
                        raise SystemExit(f"{label} did not confirm HACL* dispatch")
                    counts.add((int(count[1]),))
        if len(counts) != 1:
            raise SystemExit(f"{label} had inconsistent HACL* dispatch counts")
        calls = counts.pop()
        detail = (f"HACL* power={calls[0]} powerProduct={calls[1]}" if variant == "mixed"
                  else f"{calls[0]} HACL* calls")
        print(f"{label}: {detail}, identical {len(reference)} bytes, exit {status}",
              flush=True)
        if pairs > 1:
            for suffix, times in timings.items():
                print(f"  {suffix} process ms: median {median(times):.1f}, "
                      f"range {min(times):.1f}–{max(times):.1f}", flush=True)
        return reference

    drivers = ("AuthenticatedDraft",) if draft_only else ("NativeContest", "AuthenticatedDraft", "Tally", "Main")
    for driver in drivers:
        if driver == "Main":
            link_verifier(work, injected)
        else:
            source = work / f"{driver}.c"
            run("lake", "env", "lean", "-c", source, f"tests/{driver}.lean")
            run(*leanc, "-o", work / f"{driver}-lean", source, *libraries)
        if driver in ("NativeContest", "AuthenticatedDraft"):
            run(*leanc, "-o", work / f"{driver}-mixed", source, work / "scalar.o",
                *scalars, *libraries)
        if driver == "NativeContest":
            parts = {}
            for mark in ("empty", "left", "right"):
                encoded = compare(f"NativeContest {mark}", driver, [mark], scalar_calls=(3, 15))
                # The complete 2,489-byte two-column city part, in lowercase hex.
                if not re.fullmatch(rb"[0-9a-f]{4978}\n", encoded) or encoded in parts.values():
                    raise SystemExit(f"Missing or repeated contest encoding for {mark}")
                parts[mark] = encoded
            refusal = compare("NativeContest overvote", driver, ["overvote"], status=1,
                              scalar_calls=(0, 0))
            if refusal != b"refuse invalid-preparation\n":
                raise SystemExit("Unexpected overvote refusal")
            contest_routes(work, leanc, source, callers, scalars, libraries, parts)
            continue
        if driver == "AuthenticatedDraft":
            expected = compare("AuthenticatedDraft fixed scalars", driver, [], scalar_calls=(36, 180))
            routed = work / "AuthenticatedDraft-routed"
            run(*leanc, "-o", routed, source, *callers, work / "scalar.o", *scalars, *libraries)
            check_route(routed, [], 0, expected,
                        CITY * 12 + b"SafeVote scalar calls: power=36 powerProduct=180\n")
            print("AuthenticatedDraft: twelve exact private caller traces matched", flush=True)
            if draft_only:
                return
        if driver != "Main":
            run(*leanc, "-o", work / f"{driver}-hacl", source, *injected, *libraries)
            compare(driver, driver, [])
            continue

        example = ROOT / "examples/sv2/rehearsal"
        pin = (example / "definition.txt").read_text().strip()
        code = (example / "election.txt").read_text().strip()
        record = (example / "record.svt").read_bytes()
        args = ["verify-disposition", "test", pin, code]
        report = json.loads(compare("disposition", driver, args, record))
        ballots = []
        for index, position in enumerate((7, 9), 1):
            receipt = json.loads((example / f"receipt-{index}.json").read_bytes())
            ballots.append({"position": position, "tracker": receipt["tracker"],
                            "revision": receipt["revision"], "counted": index == 2})
        contests = [{"id": "city", "unknown": [], "groups": [
            {"ballots": 1, "cells": [{"category": "voter", "unit": "ward"}], "totals": [0, 1]}]}]
        if report["ballots"] != ballots or report["counted"] != 1 or report["contests"] != contests:
            raise SystemExit("Unexpected ballot disposition or totals")
        # Change the final count body without breaking framing. Both verifiers
        # must reach the arithmetic checks before refusing the changed record.
        changed = record[:-1] + bytes([record[-1] ^ 1])
        if compare("changed count", driver, args, changed, status=1) != b"refuse row.body-digest\n":
            raise SystemExit("Unexpected refusal for changed count body")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, nargs="?", help="pinned HACL* source archive")
    parser.add_argument("--fetch", action="store_true", help="fetch the pinned archive if missing")
    parser.add_argument("--draft-only", action="store_true",
                        help="run edge probes and compare only fixed scalar callbacks in AuthenticatedDraft")
    parser.add_argument("--trials", type=int, default=1, choices=range(1, 21),
                        help="alternate the order of 1–20 pairs of whole fixture runs")
    parser.add_argument("--public-trials", type=int, choices=range(1, 21),
                        help="override pairs for disposition and changed-count checks only")
    parser.add_argument("--bits", type=int, choices=(32, 64), default=32,
                        help="word width of the native HACL* integer API")
    args = parser.parse_args()
    if args.archive and args.fetch:
        parser.error("choose an archive or --fetch")
    archive = args.archive
    DEPS.mkdir(parents=True, exist_ok=True)
    if archive is None:
        with (DEPS / ".fetch.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            archive = hacl_archive(args.fetch)
    # The probe runs native binaries. The system temporary directory may be noexec.
    with tempfile.TemporaryDirectory(dir=DEPS) as tmp:
        test(Path(tmp), archive, args.trials, args.bits, args.draft_only,
             args.public_trials or args.trials)
