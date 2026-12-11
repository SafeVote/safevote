"""Profile the stripped HACL* reactor using its own trusted local linker map."""
import hashlib
import json
from pathlib import Path
import runpy
import subprocess

ROOT = Path(__file__).resolve().parents[1]


def main():
    binary = ROOT / "build/wasm/format2.wasm"
    module = binary.read_bytes()
    digest = hashlib.sha256(module).hexdigest()
    path = ROOT / "build/wasm-maps" / f"format2.wasm.{digest}.map"
    if not path.is_file():
        raise SystemExit("Run python3 -IB wasm/build.py --format2 --keep-link-map first")
    index = runpy.run_path(str(ROOT / "wasm/check-draft-routing.py"))["index"]
    names, _ = index(module, path.read_text())
    if not {"check_pending", "Hacl_Bignum4096_32_mod_exp_consttime_precomp"} <= set(names):
        raise SystemExit("Expected the HACL* receipt verifier")
    subprocess.run(["node", "wasm/profile-receipt.ts", digest], cwd=ROOT,
                   input=json.dumps(names).encode(), check=True)


if __name__ == "__main__":
    main()
