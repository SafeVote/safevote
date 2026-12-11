"""Small release with distinguishable public and private bytes and reviewed build inputs."""
import base64
import hashlib
import io
import json
import platform
import tarfile
from pathlib import Path

import kit_reactors
import kit_wasm


def fixture(root, kit, built, raw, *, keep_modules=True):
    report = json.loads(raw)
    directory = root / "wasm"
    directory.mkdir(exist_ok=True)
    arch = "arm64" if platform.machine() in ("aarch64", "arm64") else "x86_64"
    target = arch + ("-macos" if platform.system() == "Darwin" else "-linux")
    def sha(text):
        return hashlib.sha256(text.encode()).hexdigest()

    hacl = io.BytesIO()
    with tarfile.open(fileobj=hacl, mode="w:gz") as tar:
        for name in ("Hacl_Bignum.c", "Hacl_Bignum4096_32.c", "Hacl_GenericField32.c"):
            data = name.encode()
            info = tarfile.TarInfo("hacl-star-" + "3"*40 + "/dist/portable-gcc-compatible/" + name)
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
    (directory / "build.py").write_text("\n".join(f"{k} = {v!r}" for k, v in {
        "LEAN": "1"*40, "VIR": "2"*40, "HACL": "3"*40, "HACL_SHA256": hashlib.sha256(hacl.getvalue()).hexdigest(),
        "SYSROOT": "wasi-sysroot-33.0+m", "SYSROOT_SHA256": sha("sysroot"),
        "SDK_DIGESTS": {target: sha("sdk")},
    }.items()) + "\n")
    pins = kit_wasm._pins(root)
    for name in ("sdk", "hacl", "sysroot"):
        (kit / "wasm" / pins[name]["archive"]).write_bytes(hacl.getvalue() if name == "hacl" else name.encode())
    for name, pin in pins["sources"].items():
        (kit / "wasm" / pin["pack"]).write_bytes(name.encode())
    (kit / "wasm/inventory.json").write_bytes(kit_wasm._inventory(pins))
    pairs = {}
    for kind in kit_reactors.KINDS:
        entry = "BrowserDraft" if kind == "draft" else "BrowserFormat2"
        for name in (entry + ".lean", kind + ".c", "host.cpp", "benchmark-hacl.c",
                     "lean-layout.h", "hacl-words.h", "hacl-alloc.h"):
            (directory / name).write_text("fixture " + name)
        provider = "object:hacl/dist/portable-gcc-compatible/Hacl_"
        link = ["sdk/bin/clang++", "--target=wasm32-wasip1", "--sysroot=wasi-sysroot", "-mexec-model=reactor",
                "object:entry/" + entry + ".c", "object:source/wasm/" + kind + ".c",
                "object:source/wasm/host.cpp", "object:source/wasm/benchmark-hacl.c",
                provider + "Bignum.c", provider + "Bignum4096_32.c", "-Wl,--wrap=lean_nat_powmod"]
        wraps = ("Scalar256_power", "Scalar256_powerProduct")
        if kind == "format2":
            link.append(provider + "GenericField32.c")
            wraps = ("PublicProof_publicProduct",)
        link += ["-Wl,--wrap=lp_safevote_SafeVote_Profile_" + name for name in wraps]
        module = b"\0asm\x01\0\0\0" + kind.encode()
        pairs[kind] = {"sha256": hashlib.sha256(module).hexdigest(), "link": [*link, "-o", kind + ".wasm"]}
        if keep_modules:
            path = built / "build/wasm" / (kind + ".wasm")
            path.parent.mkdir(exist_ok=True)
            path.write_bytes(module)
            Path(str(path) + ".json").write_text(json.dumps(pairs[kind], separators=(",", ":")) + "\n")
        for asset, (kinds, _) in kit_reactors.carriers(report).items():
            if kind in kinds:
                path = built / asset
                content = path.read_bytes() + b"\n" + base64.b64encode(module)
                path.write_bytes(content)
                part = "web" if asset in report["files"]["web"] else "desk"
                report["files"][part][asset] = hashlib.sha256(content).hexdigest()
    return (json.dumps(dict(report, reactors=pairs), indent=2) + "\n").encode()
