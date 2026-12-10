"""Compare Lean and the pinned HACL* adapter on synthetic native fixtures only."""
import argparse
import os
from pathlib import Path
import re
from statistics import median
import subprocess
import tempfile
from time import perf_counter_ns

from build import IR, LEAN, ROOT, SRC, hacl_dist, output, run, test_hacl_alloc


def test(work, archive, trials, bits):
    if LEAN not in output("lake", "env", "lean", "--version"):
        raise SystemExit("Use the pinned Lean toolchain")
    dist = hacl_dist(work, archive)
    test_hacl_alloc(work, dist, wide=bits == 64)
    run("lake", "build", "safevote-reference", "SafeVote:static", "Hash:static")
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
    run(*cc, "-DSAFEVOTE_NATIVE_HACL", "-c", SRC / "benchmark-hacl.c", "-o", work / "adapter.o")
    # Only replace the generated Profile.Crypto object in disposable programs.
    # Neither the Lake archives nor any installed client is changed.
    leanc = ["lake", "env", "leanc", "-O3"]
    run(*leanc, "-Dlean_nat_powmod=sv_hacl_powmod", "-c", IR / "SafeVote/Profile/Crypto.c",
        "-o", work / "crypto.o")
    injected = [work / "crypto.o", work / "adapter.o", *objects]
    libraries = [ROOT / f".lake/build/lib/libsafevote_{name}.a" for name in ("SafeVote", "Hash")]

    def compare(label, driver, args, data=b"", status=0):
        timings = {"lean": [], "hacl": []}
        reference = None
        counts = set()
        for trial in range(trials):
            for suffix in (("hacl", "lean") if trial % 2 else ("lean", "hacl")):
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
                if suffix == "hacl":
                    count = re.fullmatch(rb"HACL\* group powers: ([1-9][0-9]*)\n", child.stderr)
                    if not count:
                        raise SystemExit(f"{label} did not confirm HACL* dispatch")
                    counts.add(int(count[1]))
        if len(counts) != 1:
            raise SystemExit(f"{label} had inconsistent HACL* dispatch counts")
        print(f"{label}: {counts.pop()} HACL* calls, identical {len(reference)} bytes, exit {status}",
              flush=True)
        if trials > 1:
            for suffix, times in timings.items():
                print(f"  {suffix} process ms: median {median(times):.1f}, "
                      f"range {min(times):.1f}–{max(times):.1f}", flush=True)

    for driver in ("Seal", "AuthenticatedDraft", "Tally", "ReferenceMain"):
        if driver == "ReferenceMain":
            source = IR / "ReferenceMain.c"
        else:
            source = work / f"{driver}.c"
            run("lake", "env", "lean", "-c", source, f"tests/{driver}.lean")
        for suffix, extra in (("lean", []), ("hacl", injected)):
            run(*leanc, "-o", work / f"{driver}-{suffix}", source, *extra, *libraries)
        if driver != "ReferenceMain":
            compare(driver, driver, ["with-profile"] if driver == "Seal" else [])
            continue
        example = ROOT / "examples/box-1"
        pin = (example / "fingerprint.txt").read_text().strip()
        record = (example / "record.ndjson").read_bytes()
        for ticket in ("counted", "superseded"):
            receipt = (example / f"{ticket}.json").read_bytes()
            compare(ticket, driver, ["recount-with-receipt", pin], receipt + record)
        compare("truncated", driver, ["recount", pin], record[:-1], status=1)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--trials", type=int, default=1, choices=range(1, 21),
                        help="alternate the order of 1–20 pairs of whole fixture runs")
    parser.add_argument("--bits", type=int, choices=(32, 64), default=32,
                        help="word width of the native HACL* integer API")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        test(Path(tmp), args.archive, args.trials, args.bits)
