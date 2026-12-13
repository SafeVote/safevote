"""Consume an approved release kit on a builder with no network access."""
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import stat
import subprocess
import sys
import tempfile
from typing import NamedTuple

# Run from the trusted checkout with Python's isolated mode. Never import
# bootstrap code or choose a verification policy from the unverified kit.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import kit_android
import kit_android_host
import kit_archive_tools
import kit_cvc5_sdk
import kit_inventory
import kit_actions
import kit_browsers
from kit_inventory import isolated_linux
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
    for component in (kit_actions, kit_archive_tools, kit_toolchain, kit_wasm, kit_npm, kit_browsers, kit_android, kit_android_host, kit_veil, kit_veil_downloads, kit_cvc5_sdk, kit_widgets):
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


def wasm_inputs(root: Path) -> dict[str, tuple]:
    """Snapshot the unpacked SDK and both source trees, including ignored files."""
    if not stat.S_ISDIR(root.lstat().st_mode):
        raise ValueError("expected a prepared Wasm directory")
    entries = {}
    pending = [root]
    while pending:
        for path in pending.pop().iterdir():
            name = path.relative_to(root).as_posix()
            # git status can refresh the index. Only exclude the administrative
            # directories of our two checkouts, never a similarly named SDK path.
            if name in ("lean4/.git", "lean-vir/.git"):
                continue
            mode = path.lstat().st_mode
            if stat.S_ISDIR(mode):
                entries[name] = ("directory",)
                pending.append(path)
            elif stat.S_ISLNK(mode):
                entries[name] = ("link", os.readlink(path))
            elif stat.S_ISREG(mode):
                entries[name] = ("file", mode & 0o111, kit_manifest.hash_file(path))
            else:
                raise ValueError(f"unexpected prepared Wasm input: {name}")
    return entries


def private_hashes(folder: Path, names) -> dict[str, str]:
    if folder.is_symlink() or not folder.is_dir() or {p.name for p in folder.iterdir()} != set(names):
        raise ValueError("unexpected private HACL* files")
    return {name: kit_manifest.hash_file(folder / name) for name in names}


class PrivateManifest(NamedTuple):
    hashes: dict[str, str]
    release_sha256: str
    encoded: bytes


def private_manifest(ordinary: bytes, inventory: str, hashes: dict[str, str]) -> PrivateManifest:
    """Bind the separate candidate to the checked release and retained inputs."""
    release = json.loads(ordinary)
    files = {"build/native-hacl/" + name: digest for name, digest in hashes.items()}
    record = dict(format="safevote-private-hacl-1", commit=release["commit"],
                  platform=release["platform"], inventory_sha256=inventory,
                  manifest_sha256=hashlib.sha256(ordinary).hexdigest(), files=files)
    encoded = (json.dumps(record, sort_keys=True, indent=2) + "\n").encode("ascii")
    return PrivateManifest(hashes, record["manifest_sha256"], encoded)


def check_saved_private(manifest: Path, saved: PrivateManifest):
    """Recheck against memory even if both copies on disk were changed together."""
    folder = manifest.parent / "native-hacl"
    if private_hashes(folder, saved.hashes) != saved.hashes:
        raise ValueError(f"private HACL* files changed before comparison: {manifest.parent}")
    if kit_manifest.hash_file(manifest) != saved.release_sha256:
        raise ValueError("release manifest changed before comparison")
    companion = manifest.with_name("private-manifest.json")
    if kit_manifest.hash_file(companion) != hashlib.sha256(saved.encoded).hexdigest():
        raise ValueError("private HACL* manifest changed before comparison")


def check_private(source: Path, kit: Path) -> dict[str, str]:
    """Check the opt-in desktop pair without adding it to the release inventory."""
    target = (platform.system(), platform.machine())
    if target == ("Linux", "x86_64"):
        suffix, checker = "so", "scripts/check-linux-draft-routing.py"
    elif target == ("Darwin", "arm64"):
        suffix, checker = "dylib", "scripts/check-desktop-draft-routing.py"
    else:
        raise ValueError("--private-hacl requires Linux x86-64 or macOS arm64")
    # kit_wasm.prepare supplied the verified archive. Never fall back to a
    # developer cache or request a download, even when running an older kit.
    archive = Path(os.environ.get("HACL", ""))
    if archive.parent != kit / "wasm" or not archive.is_file() or archive.is_symlink():
        raise ValueError("missing retained HACL* archive")
    build = source / "build"
    folder = build / "native-hacl"
    if os.path.lexists(folder):
        raise ValueError("expected a fresh private HACL* build")
    subprocess.run(["./scripts/build-native.sh", "--private-hacl"], cwd=source, check=True)
    library, runtime = f"libsafevote.{suffix}", f"libleanshared.{suffix}"
    notices = ("HACL-LICENSE", "KaRaMeL-NOTICE")
    names = (library, runtime, *notices)

    private = private_hashes(folder, names)
    if private[library] == kit_manifest.hash_file(build / library):
        raise ValueError("private HACL* library matches the ordinary library")
    for name in (runtime, *notices):
        ordinary = build / name if name == runtime else build / "web/licenses" / name
        if private[name] != kit_manifest.hash_file(ordinary):
            raise ValueError(f"private HACL* copy differs: {name}")
    subprocess.run([sys.executable, "-IB", checker, folder / library], cwd=source, check=True)
    subprocess.run([sys.executable, "-IB", "tests/test_native_selection.py"], cwd=source, check=True)
    if private != private_hashes(folder, names):
        raise ValueError("private HACL* files changed during checks")
    return private


def build(kit: Path, digest: str, output: Path, checks: bool, second: bool, *,
          models: bool = False, private_hacl: bool = False):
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
    actions = kit_actions.prepare(source, kit, output / "ci-actions")
    os.environ.update(kit_archive_tools.prepare(source, kit, output))
    tools = kit_toolchain.prepare(source, kit, output)
    os.environ.update(tools)
    native = native_inputs(Path(tools["LAKE"]).parent.parent)
    os.environ.update(kit_npm.prepare(source, kit, output))
    os.environ.update(kit_wasm.prepare(source, kit, output))
    wasm = wasm_inputs(output / "wasm")
    for component in (kit_android, kit_veil):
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
    manifest = source / "build/manifest.json"
    private = None
    if private_hacl:
        ordinary = manifest.read_bytes()
        kit_manifest.verify(source, kit, ordinary, commit, built=source, native=native)
        private = private_manifest(ordinary, digest, check_private(source, kit))
        if manifest.read_bytes() != ordinary:
            raise ValueError("release manifest changed during private HACL* check")
    kit_actions.verify_tree(source, kit, actions)
    if wasm_inputs(output / "wasm") != wasm:
        raise ValueError("prepared Wasm inputs changed during build")
    if kit_source.verify(output, kit, built=source) != commit:
        raise ValueError("source commit changed during build")
    kit_manifest.verify(source, kit, manifest.read_bytes(), commit, built=source, native=native)
    if kit_inventory.verify(kit, digest) != commit:
        raise ValueError("release kit changed during build")
    if private is not None:
        with manifest.with_name("private-manifest.json").open("xb") as stream:
            stream.write(private.encoded)
        check_saved_private(manifest, private)
        print("Private HACL* manifest SHA-256:", hashlib.sha256(private.encoded).hexdigest(), flush=True)
    return manifest, private


def isolated_command():
    if platform.system() == "Darwin":
        return ["/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)(deny network*)"]
    if platform.system() == "Linux":
        # A CI runner can drop privileges inside a fresh network namespace
        # before invoking us. Otherwise require an unprivileged namespace.
        return [] if isolated_linux() else ["unshare", "--user", "--map-root-user", "--net", "--"]
    raise ValueError("offline builds support Linux and macOS")


def run(kit: Path, digest: str, output: Path, checks: bool, twice: bool, *,
        models: bool = False, private_hacl: bool = False):
    if output.is_relative_to(kit) or any(p.exists() and p.samefile(kit) for p in output.parents):
        raise ValueError("choose a fresh output directory outside the kit")
    # No inherited npm, compiler, credential, user or Git settings.
    env = {"PATH": "/usr/bin:/bin:/usr/sbin:/sbin"}
    command = isolated_command() + [sys.executable, "-IB", str(Path(__file__).resolve()),
                                    str(kit), digest, str(output), "models" if models else str(int(checks)), str(int(twice))]
    if private_hacl:
        command.append("--private-hacl")
    with_android = (kit / kit_android_host.DIRECTORY).is_dir()
    subprocess.run(command, cwd="/", env=env, check=True)
    if with_android != (kit / kit_android_host.DIRECTORY).is_dir():
        raise ValueError("Android kit profile changed during core build")
    if with_android:
        kit_android_host.run(kit, digest, output, twice)


def main():
    kit, digest, output, mode, twice, *options = sys.argv[1:]
    if mode not in ("0", "1", "models") or twice not in ("0", "1") or options not in ([], ["--private-hacl"]):
        raise ValueError("invalid offline worker mode")
    if platform.system() == "Linux" and not isolated_linux():
        raise ValueError("expected an isolated network namespace with loopback only")
    bootstrap_path = os.environ["PATH"]
    folder = Path(output)
    if twice == "1":
        folder.mkdir(mode=0o700, parents=True)
    first, private = build(Path(kit), digest, folder / "first" if twice == "1" else folder,
                           mode != "0", False, models=mode == "models", private_hacl=bool(options))
    if twice == "0":
        return
    # Each build gets a fresh toolchain, Git object stores and npm cache.
    os.environ.clear()
    os.environ["PATH"] = bootstrap_path
    second, other = build(Path(kit), digest, folder / "second/deeper", False, True, private_hacl=bool(options))
    subprocess.run(["node", "scripts/manifest.ts", "compare", first, second],
                   cwd=second.parent.parent, check=True)
    if private is not None:
        # The first tree may have changed while the second build ran.
        check_saved_private(first, private)
        check_saved_private(second, other)
        for name, expected in private.hashes.items():
            if expected != other.hashes[name]:
                raise ValueError(f"private HACL* builds differ: {name}")
        if private.encoded != other.encoded:
            raise ValueError("private HACL* manifests differ")
        with (folder / "private-manifest.json").open("xb") as stream:
            stream.write(private.encoded)
        print("Both private HACL* pairs and notices match the separate private manifest.")
    shutil.copyfile(first, folder / "manifest.json")


if __name__ == "__main__":
    main()
