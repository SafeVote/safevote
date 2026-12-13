"""Replay the rebuilt offline receipt page in both browsers from an approved release kit."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import kit_browsers
import kit_build
import kit_inventory
import kit_manifest
import kit_npm
import kit_source
import kit_toolchain

PAGE = "build/web/remote/offline.html"


def read_build(built, name, limit):
    path = built / name
    if path.resolve(strict=True) != path:
        raise ValueError(f"Expected a rebuilt file without symlinks: {name}")
    with kit_inventory._regular(path) as stream:
        value = stream.read(limit + 1)
    if not 0 < len(value) <= limit:
        raise ValueError(f"Invalid rebuilt file size: {name}")
    return value


def receipt_page(source, kit, built, commit):
    manifest = read_build(built, "build/manifest.json", kit_manifest.MAX_BYTES)
    kit_manifest.verify(source, kit, manifest, commit)
    report = json.loads(manifest)
    page = read_build(built, PAGE, 64 * 1024**2)
    if hashlib.sha256(page).hexdigest() != report["files"]["web"][PAGE]:
        raise ValueError("Offline receipt page differs from the rebuild manifest")
    wasm = read_build(built, "build/wasm/format2.wasm", 32 * 1024**2)
    if not wasm.startswith(b"\0asm\x01\0\0\0") or base64.b64encode(wasm) not in page:
        raise ValueError("Offline receipt page does not contain the rebuilt verifier")
    if ("reactors" in report
            and hashlib.sha256(wasm).hexdigest() != report["reactors"]["format2"]["sha256"]):
        raise ValueError("Rebuilt verifier differs from the manifest reactor")
    path = source / PAGE
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("xb") as output:
        output.write(page)


def restore_node(source, kit, work):
    [(url, digest)] = [(url, digest) for url, digest in kit_toolchain._releases(source).items()
                       if url.startswith("https://nodejs.org/dist/")]
    archive = work / Path(url).name
    shutil.copyfile(kit / "toolchain" / archive.name, archive)
    kit_toolchain._check(archive, digest)
    release = work / "node"
    release.mkdir()
    subprocess.run(["tar", "-xzf", archive, "-C", release, "--strip-components", "1",
                    "--no-same-owner"], stdin=subprocess.DEVNULL, check=True)
    return release


def tests_cache(source, kit, work):
    """Populate only the integrity-addressed tarballs used by npm ci in tests/."""
    lock = (source / "tests/package-lock.json").read_bytes()
    packages = kit_npm._locked_packages(source, "tests", lock)
    cache = work / "npm-cache"
    cache.mkdir()
    for name, entry in packages.items():
        if not name:
            continue
        algorithm, _, value = entry["integrity"].partition("-")
        digest = base64.b64decode(value, validate=True)
        if algorithm != "sha512" or len(digest) != 64:
            raise ValueError(f"Invalid tests/ lockfile integrity for {name}")
        target = kit_npm._content(cache, digest.hex())
        if target.exists():
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        with kit_inventory._regular(kit / "npm" / (digest.hex() + ".tgz")) as stream:
            data = stream.read()
        if hashlib.sha512(data).digest() != digest:
            raise ValueError(f"Kit archive differs from tests/ lockfile: {name}")
        target.write_bytes(data)
    return cache


def replay(kit, digest, built, output):
    if os.path.lexists(output) or any(
            parent.samefile(root) for parent in output.parents for root in (kit, built)):
        raise ValueError("Choose a fresh output outside the kit and supplied build")
    commit = kit_inventory.verify(kit, digest)
    if kit_source.verify(ROOT, kit, built=built) != commit:
        raise ValueError("Rebuilt source and kit inventory name different commits")
    output.mkdir(mode=0o700)
    try:
        with tempfile.TemporaryDirectory(dir=output) as temporary:
            work = Path(temporary)
            source = kit_source.prepare(ROOT, kit, work)
            if kit_source.verify(ROOT, kit, built=source) != commit:
                raise ValueError("Restored browser test source differs from the approved commit")
            receipt_page(source, kit, built, commit)
            release = restore_node(source, kit, work)
            node = release / "bin/node"
            npm = release / "lib/node_modules/npm/bin/npm-cli.js"
            cache = tests_cache(source, kit, work)
            engines = kit_browsers.prepare(source, kit, output / "engines")
            home = work / "home"
            home.mkdir()
            # A short temporary path accommodates Chromium's Unix socket path limit.
            with tempfile.TemporaryDirectory() as browser_tmp:
                env = dict(PATH=str(release / "bin") + os.pathsep + os.defpath,
                           HOME=str(home), CFFIXED_USER_HOME=str(home), XDG_CACHE_HOME=str(home / ".cache"),
                           LC_ALL="C", TMPDIR=browser_tmp, TMP=browser_tmp, TEMP=browser_tmp,
                           npm_config_cache=str(cache), npm_config_userconfig=str(home / "npmrc"),
                           npm_config_globalconfig=str(home / "global-npmrc"),
                           npm_config_update_notifier="false", PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD="1",
                           PLAYWRIGHT_BROWSERS_PATH=str(engines))
                subprocess.run([node, npm, "ci", "--offline", "--ignore-scripts", "--no-audit", "--no-fund"],
                               cwd=source / "tests", env=env, stdin=subprocess.DEVNULL, check=True)
                subprocess.run([node, "tests/replay_kit_browsers.ts"], cwd=source, env=env,
                               stdin=subprocess.DEVNULL, check=True)
            kit_browsers.verify_tree(source, kit, engines)
        print(f"{commit}: verified rebuilt receipt page and restored browser trees")
    except BaseException:
        shutil.rmtree(output)
        raise


def main():
    cli = argparse.ArgumentParser(prog=Path(__file__).name, description=__doc__)
    cli.add_argument("kit", type=Path)
    cli.add_argument("--digest", required=True, help="independently approved kit inventory SHA-256")
    cli.add_argument("--build", type=Path, required=True, help="rebuilt source containing build/manifest.json")
    cli.add_argument("--output", type=Path, required=True)
    args = cli.parse_args()
    output = args.output.parent.resolve(strict=True) / args.output.name
    replay(args.kit.resolve(strict=True), args.digest, args.build.resolve(strict=True), output)


if __name__ == "__main__":
    worker = "import runpy, sys; runpy.run_path(sys.argv.pop(1))['main']()"
    subprocess.run([*kit_build.isolated_command(), sys.executable, "-IB", "-c", worker,
                    str(Path(__file__).resolve()), *sys.argv[1:]],
                   env={"PATH": os.defpath}, check=True)
