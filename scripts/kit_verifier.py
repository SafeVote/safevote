"""Native CLI source and toolchain edges for a builder's signed release evidence."""
import json
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))

import kit_reactors
from kit_manifest import hash_file
from kit_toolchain import _pin

ARTIFACT = ".lake/build/bin/safevote"
MODULES = "scripts/kit_verifier_modules.txt"
RECIPE = ("Makefile", "lakefile.toml", "lake-manifest.json", "lean-toolchain",
          "lean-toolchain.sha256", "scripts/manifest.ts", MODULES)


def link_modules(built):
    # Read the linker response file produced by the pinned Lake. No shell
    # interpretation or following paths. Only compiled Lean module objects
    # are covered here. The toolchain supplies separate linker arguments.
    rsp = built / (ARTIFACT + ".rsp")
    if rsp.is_symlink() or not rsp.is_file() or rsp.stat().st_size > 1024 * 1024:
        raise ValueError("missing or invalid native verifier linker response")
    result = []
    ir = built.resolve() / ".lake/build/ir"
    for line in rsp.read_text().splitlines():
        if not re.fullmatch(r'"[^"\n]+"', line):
            raise ValueError("invalid native verifier linker argument")
        arg = line[1:-1]
        if not arg.endswith(".c.o.export"):
            if not arg.startswith("-") and (arg.startswith("@") or arg.endswith((".o", ".o.export", ".a"))):
                raise ValueError("unexpected native verifier link input")
            continue
        path = Path(arg)
        prefix = ir if path.is_absolute() else Path(".lake/build/ir")
        if not path.is_relative_to(prefix):
            raise ValueError("unexpected native verifier link input")
        relative = path.relative_to(prefix).as_posix().removesuffix(".c.o.export")
        if not re.fullmatch(r"[A-Za-z0-9_]+(?:/[A-Za-z0-9_]+)*", relative):
            raise ValueError("invalid native verifier module path")
        result.append(relative.replace("/", "."))
    if not result or len(result) != len(set(result)):
        raise ValueError("missing or duplicate native verifier module")
    return sorted(result)


def inputs(source, kit, report, built=None):
    """Use only after checking the kit, its archived source and release manifest."""
    inventory = json.loads((kit / "inventory.json").read_bytes())
    files = inventory["files"]
    target = report["platform"]
    system, arch = target.split("-")
    version = (source / "lean-toolchain").read_text().strip().removeprefix("leanprover/lean4:v")
    name = f"lean-{version}-{system}{'_aarch64' if arch == 'arm64' else ''}.tar.zst"
    archive = "toolchain/" + name
    url = f"https://github.com/leanprover/lean4/releases/download/v{version}/{name}"
    if files.get(archive) != _pin(source / "lean-toolchain.sha256", url):
        raise ValueError("native verifier compiler archive differs from its source pin")
    modules = (source / MODULES).read_text(encoding="ascii").splitlines()
    if ("Main" not in modules or modules != sorted(set(modules))
            or any(not re.fullmatch(r"Main|(?:SafeVote|Hash)(?:\.[a-zA-Z0-9_]+)+", name) for name in modules)):
        raise ValueError("invalid native verifier module inventory")
    if built is not None and link_modules(built) != modules:
        raise ValueError("native verifier link differs from the reviewed module inventory")
    paths = [("third_party/lean4-hash/" if name.startswith("Hash.") else "")
             + name.replace(".", "/") + ".lean" for name in modules]
    compiler_files = {"source/source.tar": files["source/source.tar"], archive: files[archive]}
    return {
        "artifact": ARTIFACT, "sha256": report["files"]["verifier"][ARTIFACT],
        "kitFiles": compiler_files,
        "recipe": {path: hash_file(source / path) for path in RECIPE},
        "linkedSources": {path: hash_file(source / path) for path in paths},
        "wasm": kit_reactors.inputs(source, kit, report, built, compiler_files),
    }


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python3 -IB scripts/kit_verifier.py BUILT_SOURCE")
    print("\n".join(link_modules(Path(sys.argv[1]))))
