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


def contest_routes(work, cc, leanc, source, scalars, libraries, parts):
    # Extra, untimed binaries. Observe calls from Profile.Crypto only.
    # Neither the ordinary reference nor the timed mixed link uses this shim.
    guard = work / "public-powers.o"
    crypto = work / "checked-crypto.o"
    run(*cc, "-c", SRC / "test-native-routing.c", "-o", guard)
    run(*leanc, "-Dlean_nat_powmod=sv_checked_public_power", "-c",
        IR / "SafeVote/Profile/Crypto.c", "-o", crypto)
    routed = work / "NativeContest-routed"
    control = work / "NativeContest-control"
    run(*leanc, "-o", routed, source, guard, crypto, work / "scalar.o", *scalars, *libraries)
    run(*leanc, "-o", control, source, guard, crypto, *libraries)

    def check(program, mark, status, expected, trace):
        child = subprocess.run([program, mark], cwd=work, capture_output=True, timeout=60)
        if (child.returncode, child.stdout, child.stderr) != (status, expected, trace):
            raise SystemExit(f"Unexpected power route for {program.name} {mark}")

    init = b"ordinary inverse\n"
    public = init + b"ordinary fixture key\nordinary membership\n"
    private = b"SafeVote scalar calls: power=3 powerProduct=15\n"
    check(routed, "invalid", 2, b"", init)
    check(routed, "overvote", 1, b"refuse invalid-preparation\n", public)
    for mark, encoded in parts.items():
        check(routed, mark, 0, encoded, public + private)
    # Without the fixed-width callbacks, the first encryption nonce would
    # go through ordinary group power. Stop before evaluating it.
    check(control, "left", 86, b"", public + b"unexpected ordinary power\n")
    print("NativeContest Profile.Crypto calls matched inverse, fixture key and membership, "
          "ordinary scalar fallback rejected", flush=True)


def test(work, archive, trials, bits, draft_only):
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
    # Keep the module initializer, but give both original definitions and
    # their boxed thunks unused names. Only the adapter supplies the two direct
    # callbacks. The mixed program links ordinary Profile.Crypto from Lake.
    rename = [f"-Dlp_safevote_SafeVote_Profile_Scalar256_{name}=unused_{name}"
              for name in ("power", "powerProduct", "power___boxed", "powerProduct___boxed")]
    run(*leanc, *rename, "-c", IR / "SafeVote/Profile/ScalarPower.c", "-o", work / "scalar.o")

    def compare(label, driver, args, data=b"", status=0, *, scalar_calls=None):
        variant = "mixed" if scalar_calls is not None else "hacl"
        timings = {"lean": [], variant: []}
        reference = None
        counts = set()
        for trial in range(trials):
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
        if trials > 1:
            for suffix, times in timings.items():
                print(f"  {suffix} process ms: median {median(times):.1f}, "
                      f"range {min(times):.1f}–{max(times):.1f}", flush=True)
        return reference

    drivers = ("AuthenticatedDraft",) if draft_only else ("NativeContest", "AuthenticatedDraft", "Tally", "Main")
    for driver in drivers:
        if driver == "Main":
            source = IR / "Main.c"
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
            contest_routes(work, cc, leanc, source, scalars, libraries, parts)
            continue
        if driver == "AuthenticatedDraft":
            compare("AuthenticatedDraft fixed scalars", driver, [], scalar_calls=(36, 180))
            if draft_only:
                return
        run(*leanc, "-o", work / f"{driver}-hacl", source, *injected, *libraries)
        if driver != "Main":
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
        test(Path(tmp), archive, args.trials, args.bits, args.draft_only)
