"""Bind normalized, successful browser reactor links to the approved build and kit."""
import base64
import hashlib
import json
import re
from pathlib import Path
import tarfile

import kit_wasm
from kit_manifest import hash_file

KINDS = ("draft", "format2")
ASSETS = {"build/web/scripts/dev/app.js": KINDS, "build/format2-voter/app.js": KINDS,
          "build/web/remote/offline.html": ("format2",), "build/organizer-review/organizer.js": ()}
SHA = re.compile(r"[0-9a-f]{64}")


def carriers(report):
    assets = {name: (kinds, report["files"]["web"][name]) for name, kinds in ASSETS.items()}
    if "desk" in report["files"]:
        name = "build/SafeVote Desk.app/Contents/Resources/web/index.html"
        assets[name] = (("draft",), report["files"]["desk"][name])
    return assets


def records(value):
    if not isinstance(value, dict) or set(value) != set(KINDS):
        raise ValueError("expected both Wasm link records")
    result = {}
    for kind in KINDS:
        row = value[kind]
        if not isinstance(row, dict) or set(row) != {"sha256", "link"}:
            raise ValueError("invalid Wasm link record")
        digest, link = row["sha256"], row["link"]
        if (not isinstance(digest, str) or not SHA.fullmatch(digest) or not isinstance(link, list)
                or not 1 <= len(link) <= 8192 or not all(isinstance(arg, str) and
                    re.fullmatch(r"[!-~]{1,512}", arg) for arg in link)):
            raise ValueError("invalid Wasm link record")
        result[kind] = {"sha256": digest, "link": link}
    return result


def _providers(kit, pin):
    names = ("Hacl_Bignum.c", "Hacl_Bignum4096_32.c", "Hacl_GenericField32.c")
    paths = {f"hacl-star-{pin['commit']}/dist/portable-gcc-compatible/{name}": name for name in names}
    digests = {}
    try:
        tar = tarfile.open(kit / "wasm" / pin["archive"], "r:gz")
    except tarfile.TarError as exc:
        raise ValueError("invalid HACL* source archive") from exc
    with tar:
        for member in tar:
            name = paths.get(member.name)
            if name is None:
                continue
            if name in digests or not member.isfile() or not 0 < member.size <= 1024 * 1024:
                raise ValueError("invalid HACL* arithmetic source")
            with tar.extractfile(member) as stream:
                digests[name] = hashlib.sha256(stream.read()).hexdigest()
    if set(digests) != set(names):
        raise ValueError("missing HACL* arithmetic source")
    return digests


def _sources(source, kind, args):
    entry = "BrowserDraft" if kind == "draft" else "BrowserFormat2"
    adapter = "lp_safevote_SafeVote_Profile_"
    wraps = {"-Wl,--wrap=lean_nat_powmod"} | {
        "-Wl,--wrap=" + adapter + symbol for symbol in
        (("Scalar256_power", "Scalar256_powerProduct") if kind == "draft" else ("PublicProof_publicProduct",))}
    provider = "hacl/dist/portable-gcc-compatible/"
    hacl = {provider + name for name in ("Hacl_Bignum.c", "Hacl_Bignum4096_32.c")}
    if kind == "format2":
        hacl.add(provider + "Hacl_GenericField32.c")
    objects = [arg[7:] for arg in args if arg.startswith("object:")]
    required = {"entry/" + entry + ".c", "source/wasm/" + kind + ".c", "source/wasm/host.cpp",
                "source/wasm/benchmark-hacl.c"}
    if (args[:4] != ["sdk/bin/clang++", "--target=wasm32-wasip1", "--sysroot=wasi-sysroot", "-mexec-model=reactor"]
            or args[-2:] != ["-o", kind + ".wasm"] or {a for a in args if "--wrap=" in a} != wraps
            or {p for p in objects if p.startswith("hacl/")} != hacl or not required.issubset(objects)
            or len(set(objects)) != len(objects)):
        raise ValueError(f"unexpected {kind} Wasm link or arithmetic provider")
    paths = {"wasm/build.py", "wasm/" + entry + ".lean", "wasm/hacl-alloc.h",
             "wasm/hacl-words.h", "wasm/lean-layout.h"}
    for obj in objects:
        if not re.fullmatch(r"(?:[A-Za-z0-9_.-]+/)+[A-Za-z0-9_.-]+\.(?:cpp|c)", obj) or any(
                p in ("..", ".") for p in obj.split("/")):
            raise ValueError("invalid Wasm object path")
        if obj.startswith("project-ir/"):
            module = obj[11:-2] + ".lean"
            paths.add(("third_party/lean4-hash/" if module.startswith("Hash/") else "") + module)
        elif obj.startswith("source/wasm/"):
            paths.add(obj.removeprefix("source/"))
        elif not (obj.startswith(("lean4/src/runtime/", "lean4/stage0/stdlib/", "lean-vir/wasm/", "hacl/"))
                  or obj == "entry/" + entry + ".c"):
            raise ValueError("unknown Wasm object origin")
    return {p: hash_file(source / p) for p in sorted(paths)}


def inputs(source, kit, report, built, compiler_files):
    pairs = records(report.get("reactors"))
    pins = kit_wasm._pins(source)
    wasm_inventory = kit / "wasm/inventory.json"
    if wasm_inventory.read_bytes() != kit_wasm._inventory(pins):
        raise ValueError("Wasm toolchain inventory differs from source pins")
    inventory = json.loads((kit / "inventory.json").read_bytes())["files"]
    archives = {**compiler_files, "wasm/inventory.json": inventory["wasm/inventory.json"]}
    for name in ("hacl", "sdk", "sysroot"):
        pin = pins[name]
        path = "wasm/" + pin["archive"]
        if inventory.get(path) != pin["sha256"]:
            raise ValueError(f"Wasm {name} archive differs from source pin")
        archives[path] = pin["sha256"]
    for source_pin in pins["sources"].values():
        path = "wasm/" + source_pin["pack"]
        archives[path] = inventory[path]

    providers = _providers(kit, pins["hacl"])
    assets = carriers(report)
    results = {}
    for kind, record in pairs.items():
        digest, link = record["sha256"], record["link"]
        sources = _sources(source, kind, link)
        if built is not None:
            path = built / "build/wasm" / (kind + ".wasm")
            if path.is_symlink() or not path.is_file() or not 8 <= path.stat().st_size <= 32 * 1024**2:
                raise ValueError("invalid built Wasm module")
            module = path.read_bytes()
            if hashlib.sha256(module).hexdigest() != digest:
                raise ValueError("built Wasm module differs from release manifest")
            sidecar = Path(str(path) + ".json")
            expected = (json.dumps(record, separators=(",", ":")) + "\n").encode("ascii")
            if sidecar.is_symlink() or not sidecar.is_file() or sidecar.stat().st_size != len(expected) or sidecar.read_bytes() != expected:
                raise ValueError("built Wasm link differs from release manifest")
            encoded = base64.b64encode(module)
            for asset, (kinds, _) in assets.items():
                asset_path = built / asset
                if asset_path.stat().st_size > 64 * 1024**2:
                    raise ValueError("oversized Wasm carrier asset")
                content = asset_path.read_bytes()
                if (encoded in content) != (kind in kinds):
                    raise ValueError(f"wrong embedded {kind} Wasm in {asset}")
        results[kind] = {"sha256": digest, "linkSha256": hashlib.sha256(
            json.dumps(link, separators=(",", ":")).encode("ascii")).hexdigest(),
            "assets": {a: value for a, (kinds, value) in assets.items() if kind in kinds},
            "sourceFiles": sources,
            "providerFiles": {name: digest for name, digest in providers.items()
                              if "object:hacl/dist/portable-gcc-compatible/" + name in link}}
    return {"kitFiles": archives, "modules": results}
