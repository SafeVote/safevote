"""Run the Quint/Veil checks inside the network-isolated kit worker."""
import hashlib
import os
from pathlib import Path
import subprocess

import kit_cvc5_sdk


def _digest(workspace, names):
    # Quint 0.35.0 dist/src/veil.js hashes each relative name then its bytes.
    digest = hashlib.sha256()
    for name in names:
        digest.update(name.encode())
        digest.update((workspace / name).read_bytes())
    return digest.hexdigest()


def run(source: Path, kit: Path, work: Path, env: dict[str, str], *, full: bool = False) -> None:
    source, work = source.resolve(strict=True), work.resolve(strict=True)
    workspace = work / "veil"
    tools = work / "toolchain"
    node, lean = tools / "node/bin", tools / "veil-lean/bin"
    init = tools / "elan-init"
    curl = work / "veil-downloads/curl"
    cache = work / "npm-cache"
    specs = source / "specs"
    quint = specs / "node_modules/@informalsystems/quint/dist/src"
    if (not (kit / "veil").is_dir() or workspace.is_symlink()
            or not (workspace / ".lake/packages").is_dir() or not cache.is_dir()
            or env.get("CURL") != str(curl) or env.get("npm_config_cache") != str(cache)):
        raise ValueError("Expected the prepared offline Veil profile")
    for exe in (init, curl, node / "node", node / "npm", lean / "lean", lean / "lake", lean / "leanc"):
        if not exe.is_file() or not os.access(exe, os.X_OK):
            raise ValueError(f"Missing Veil tool: {exe}")
    marker = workspace / ".quint-built"
    if os.path.lexists(marker):
        raise ValueError("Expected a fresh Veil workspace")
    deps = ["lakefile.lean", "lean-toolchain", "lake-manifest.json"]
    modules = sorted("Quint/" + p.name for p in (workspace / "Quint").glob("*.lean"))
    library = [*deps, "Quint.lean", *modules]
    expected = _digest(workspace, library)
    shipped = quint / "lean"
    if (not modules or modules != sorted("Quint/" + p.name for p in (shipped / "Quint").glob("*.lean"))
            or _digest(shipped, library) != expected):
        raise ValueError("Installed Quint library differs from the restored workspace")

    home = work / "veil-home"
    home.mkdir(mode=0o700)
    elan, config = tools / "veil-elan", home / ".quint"
    elan.mkdir(mode=0o700)
    (config / "veil").mkdir(parents=True)
    # Let Quint install into the restored packages, using its own workspace
    # name and writing its own success marker only after Lake completes.
    (config / "veil" / ("workspace-" + _digest(workspace, deps)[:16])).symlink_to(workspace)
    child = {
        "HOME": str(home), "CFFIXED_USER_HOME": str(home), "ELAN_HOME": str(elan),
        "LAKE_NO_CACHE": "true", "LEAN_NUM_THREADS": "3",
        "QUINT_HOME": str(config), "XDG_CACHE_HOME": str(home / ".cache"),
        "TMPDIR": str(work / "tmp"), "CLANG_MODULE_CACHE_PATH": str(home / "clang"),
        "PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "LC_ALL": "C", "CURL": str(curl),
        "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_ALLOW_PROTOCOL": "", "GIT_NO_LAZY_FETCH": "1", "GIT_TERMINAL_PROMPT": "0",
        "npm_config_cache": str(cache), "npm_config_offline": "true",
        "npm_config_ignore_scripts": "true", "npm_config_audit": "false",
        "npm_config_fund": "false", "npm_config_update_notifier": "false",
        "npm_config_userconfig": str(home / "npmrc"),
        "npm_config_globalconfig": str(home / "global-npmrc"),
    }
    subprocess.run([init, "-y", "--no-modify-path", "--default-toolchain", "none"],
                   cwd=home, env=child, check=True)
    binary = elan / "bin/elan"
    if not binary.is_file() or not os.access(binary, os.X_OK):
        raise ValueError("Veil bootstrap did not install Elan")
    # cvc5 invokes clang by name with -stdlib=libc++. Lean's bundled clang
    # lacks the host C++ headers. Expose only the pinned Lean entry points
    # here. The optional SDK lane adds a pinned clang wrapper for the FFI.
    commands = home / "lean-bin"
    commands.mkdir(mode=0o700)
    for name in ("lean", "lake", "leanc"):
        (commands / name).symlink_to(lean / name)
    kit_cvc5_sdk.prepare(source, kit, work, commands)
    child["PATH"] = os.pathsep.join([str(curl.parent), str(commands), str(node),
                                     str(elan / "bin"), child["PATH"]])
    subprocess.run([node / "node", quint / "cli.js", "veil", "install"],
                   cwd=specs, env=child, check=True)
    if marker.is_symlink() or not marker.is_file() or marker.read_bytes() != expected[:16].encode():
        raise ValueError("Quint did not finish the expected Veil build")
    # The unfiltered driver includes all groups and the general witness proof.
    selection = [] if full else ["clock-retention", "step"]
    subprocess.run([node / "node", specs / "check.ts", "verify", *selection],
                   cwd=source, env=child, check=True)
