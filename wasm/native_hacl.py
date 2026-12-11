"""64-bit private power objects for the simulator and optional desktop library."""
import fcntl
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build as core  # noqa: E402

SCALAR = core.IR / "SafeVote/Profile/ScalarPower.c"


def scalar_objects(work, dist, cc, flags, objects, index, *, cleanup=False):
    # As in wasm/test-native-hacl.py, preserve the module initializer and
    # rename only the two private operations and their boxed thunks.
    rename = [f"-Dlp_safevote_SafeVote_Profile_Scalar256_{name}=unused_{name}"
              for name in ("power", "powerProduct", "power___boxed", "powerProduct___boxed")]
    mixed = objects.copy()
    replacement = work / "scalar.o"
    core.run(cc, *flags, "-std=c11", *rename, "-c", SCALAR, "-o", replacement)
    mixed[index] = replacement
    portable = dist / "portable-gcc-compatible"
    common = [cc, *flags, "-std=c11", "-D_DEFAULT_SOURCE", "-DSAFEVOTE_HACL_64",
              f"-I{portable}", f"-I{dist}/karamel/include", f"-I{dist}/karamel/krmllib/dist/minimal"]
    for name in ("Hacl_Bignum", "Hacl_Bignum4096"):
        obj = work / (name + ".o")
        # Only the serial simulator diagnostic observes the fixed module's
        # live work arrays. Hacl_Bignum still provides the actual arithmetic.
        redirect = []
        if cleanup and name == "Hacl_Bignum4096":
            redirect = [f"-DHacl_Bignum_Karatsuba_bn_karatsuba_{op}_uint64=observe_{op}"
                        for op in ("mul", "sqr")]
        core.run(*common, "-include", core.SRC / "hacl-alloc.h", *redirect, "-c", portable / (name + ".c"),
                 "-o", obj)
        mixed.append(obj)
    if cleanup:
        monitor = work / "monitor.o"
        core.run(*common, "-c", core.SRC / "test-hacl-scratch.c", "-o", monitor)
        mixed.append(monitor)
        common.append("-DSV_HACL_CHECK_CLEANUP")
    adapter = work / "adapter.o"
    core.run(*common, "-DSAFEVOTE_NATIVE_HACL", "-DSV_HACL_SCALARS_ONLY=1", "-c",
             core.SRC / "benchmark-hacl.c", "-o", adapter)
    mixed.append(adapter)
    return mixed, common


def desktop(work, fetch, cc, *flags):
    if core.output("lean", "--githash") != core.LEAN:
        raise SystemExit("Use the pinned Lean toolchain")
    rsp = work / "objects.rsp"
    objects = [Path(line) for line in rsp.read_text().splitlines()]
    scalar = Path(str(SCALAR.relative_to(core.ROOT)) + ".o.export")
    if objects.count(scalar) != 1:
        raise SystemExit("Expected one ScalarPower object in the native closure")
    core.DEPS.mkdir(parents=True, exist_ok=True)
    with (core.DEPS / ".fetch.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        archive = core.hacl_archive(fetch)
    if not archive.is_file():
        raise SystemExit("Expected a local HACL* source archive")
    dist = core.hacl_dist(work, archive)
    # Hide the experimental backend and its renamed Lean fallbacks. Keep
    # Profile.Crypto, the bridge and all other objects exactly as in Lake.
    flags = [*flags, "-DNDEBUG", "-fvisibility=hidden", "-DSV_HACL_CLIENT",
             f"-ffile-prefix-map={work}=hacl"]
    mixed, _ = scalar_objects(work, dist, cc, flags, objects, objects.index(scalar))
    rsp.write_text("".join(f"{obj}\n" for obj in mixed))
    for name, content in core.hacl_notices(dist).items():
        (work / name).write_bytes(content)


if __name__ == "__main__":
    desktop(Path(sys.argv[1]), sys.argv[2] == "--fetch", *sys.argv[3:])
