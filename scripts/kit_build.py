"""Consume an approved release kit on a builder with no network access."""
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile

# Run from the trusted checkout with Python's isolated mode. Never import
# bootstrap code or choose a verification policy from the unverified kit.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import kit_android
import kit_inventory
import kit_manifest
import kit_npm
import kit_source
import kit_toolchain
import kit_veil
import kit_veil_downloads
import kit_veil_run
import kit_widgets
import kit_wasm


def check(kit: Path, digest: str, work: Path):
    commit = kit_inventory.verify(kit, digest)
    if kit_source.verify(work, kit) != commit:
        raise ValueError("source and inventory name different commits")
    source = kit_source.prepare(work, kit, work)
    for component in (kit_toolchain, kit_wasm, kit_npm, kit_android, kit_veil, kit_veil_downloads, kit_widgets):
        component.verify(source, kit)
    return source, commit


def verify(kit: Path, digest: str) -> str:
    with tempfile.TemporaryDirectory() as work:
        return check(kit, digest, Path(work))[1]


def native_inputs(prefix: Path) -> kit_manifest.NativeInputs:
    # Mirror scripts/manifest.ts (first version line) and build-native.sh
    # (unmodified runtime copy). Never select a compiler from the host PATH.
    suffix = "dylib" if platform.system() == "Darwin" else "so"
    runtime = kit_manifest.hash_file(prefix / "lib/lean" / f"libleanshared.{suffix}")
    clang = subprocess.check_output([prefix / "bin/clang", "--version"], text=True)
    return kit_manifest.NativeInputs(clang.strip().partition("\n")[0], runtime)


def build(kit: Path, digest: str, output: Path, checks: bool, second: bool, *, models: bool = False):
    output.mkdir(mode=0o700, parents=True)
    home, tmp = output / "home", output / "tmp"
    home.mkdir()
    tmp.mkdir()
    os.umask(0o077 if second else 0o022)
    os.environ.update(HOME=str(home), TMPDIR=str(tmp), TZ="Asia/Kolkata" if second else "UTC",
                      LC_ALL="C" if second else "C.UTF-8", GIT_CONFIG_NOSYSTEM="1",
                      GIT_TERMINAL_PROMPT="0", GIT_ALLOW_PROTOCOL="", GIT_NO_LAZY_FETCH="1",
                      GIT_CONFIG_GLOBAL=os.devnull, PYTHONNOUSERSITE="1",
                      CFFIXED_USER_HOME=str(home), XDG_CACHE_HOME=str(home / ".cache"),
                      CLANG_MODULE_CACHE_PATH=str(home / "clang"),
                      SWIFT_MODULECACHE_PATH=str(home / "swift"),
                      npm_config_userconfig=str(home / "user-npmrc"),
                      npm_config_globalconfig=str(home / "global-npmrc"))
    tempfile.tempdir = str(tmp)
    source, commit = check(kit, digest, output)
    if models and not (kit / "veil").is_dir():
        raise ValueError("--models requires a release kit collected with SAFEVOTE_KIT_VEIL_PACKAGES")
    tools = kit_toolchain.prepare(source, kit, output)
    os.environ.update(tools)
    native = native_inputs(Path(tools["LAKE"]).parent.parent)
    for component in (kit_npm, kit_wasm, kit_android, kit_veil):
        os.environ.update(component.prepare(source, kit, output))
    # Keep Lake's download adapter and widget policy out of the core environment.
    model_env = kit_veil_downloads.prepare(source, kit, output)
    model_env.update(kit_widgets.prepare(source, kit, output))
    print(f"Building {commit} offline in {source}", flush=True)
    targets = ["manifest", "verify"]
    if checks or models:
        targets.extend(["proofs", "spec"])
    if models:
        targets.append("independent-kernel")
    subprocess.run(["make", *targets, "COMMIT=" + commit], cwd=source, check=True)
    if (checks or models) and (kit / "veil").is_dir():
        kit_veil_run.run(source, kit, output, model_env, full=models)
    if kit_source.verify(output, kit, built=source) != commit:
        raise ValueError("source commit changed during build")
    manifest = source / "build/manifest.json"
    kit_manifest.verify(source, kit, manifest.read_bytes(), commit, built=source, native=native)
    if kit_inventory.verify(kit, digest) != commit:
        raise ValueError("release kit changed during build")
    return manifest


def isolated_command():
    if platform.system() == "Darwin":
        return ["/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)(deny network*)"]
    if platform.system() == "Linux":
        # A CI runner can drop privileges inside a fresh network namespace
        # before invoking us. Otherwise require an unprivileged namespace.
        return [] if isolated_linux() else ["unshare", "--user", "--map-root-user", "--net", "--"]
    raise ValueError("offline builds support Linux and macOS")


def isolated_linux():
    interfaces = Path("/proc/net/dev").read_text().splitlines()[2:]
    return {line.split(":", 1)[0].strip() for line in interfaces} == {"lo"}


def run(kit: Path, digest: str, output: Path, checks: bool, twice: bool, *, models: bool = False):
    if output.is_relative_to(kit) or any(p.exists() and p.samefile(kit) for p in output.parents):
        raise ValueError("choose a fresh output directory outside the kit")
    zstd = shutil.which("zstd")
    if not zstd:
        raise ValueError("install zstd on the bootstrap host")
    # No inherited npm, compiler, credential, user or Git settings. Expose
    # only the host utilities and the selected zstd decoder during bootstrap.
    with tempfile.TemporaryDirectory() as tools:
        (Path(tools) / "zstd").symlink_to(Path(zstd).resolve())
        env = {"PATH": "/usr/bin:/bin:/usr/sbin:/sbin:" + tools}
        command = isolated_command() + [sys.executable, "-IB", str(Path(__file__).resolve()),
                                        str(kit), digest, str(output), "models" if models else str(int(checks)), str(int(twice))]
        subprocess.run(command, cwd="/", env=env, check=True)


def main():
    kit, digest, output, mode, twice = sys.argv[1:]
    if mode not in ("0", "1", "models") or twice not in ("0", "1"):
        raise ValueError("invalid offline worker mode")
    if platform.system() == "Linux" and not isolated_linux():
        raise ValueError("expected an isolated network namespace with loopback only")
    bootstrap_path = os.environ["PATH"]
    folder = Path(output)
    if twice == "1":
        folder.mkdir(mode=0o700, parents=True)
    first = build(Path(kit), digest, folder / "first" if twice == "1" else folder,
                  mode != "0", False, models=mode == "models")
    if twice == "0":
        return
    # Each build gets a fresh toolchain, Git object stores and npm cache.
    os.environ.clear()
    os.environ["PATH"] = bootstrap_path
    second = build(Path(kit), digest, folder / "second/deeper", False, True)
    subprocess.run(["node", "scripts/manifest.ts", "compare", first, second],
                   cwd=second.parent.parent, check=True)
    shutil.copyfile(first, folder / "manifest.json")


if __name__ == "__main__":
    main()
