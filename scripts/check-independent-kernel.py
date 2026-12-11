"""Replay selected compiled proofs with the Lean toolchain's Rust checker."""

import json
import os
from pathlib import Path
import re
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parents[1]
LAKE = os.environ.get("LAKE", "lake")
CONFIG = {
    "use_stdin": True,
    "permitted_axioms": ["propext", "Classical.choice", "Quot.sound"],
    "unpermitted_axiom_hard_error": True,
    "nat_extension": True,
    "string_extension": True,
    "num_threads": 2,
    "print_axioms": False,
    "print_success_message": True,
}


def checked_count(result):
    result.check_returncode()
    match = re.fullmatch(rb"Checked ([1-9][0-9]*) declarations with no errors\s*", result.stdout)
    if not match:
        raise SystemExit(f"Unexpected nanoda response: {result.stdout!r}")
    return int(match[1])


def controls(checker, exporter):
    """Use a small authentic theorem, then break one property at a time."""
    module = "SafeVote.Format2.AdmissionWindow"
    name = module + ".reserve_iff"
    original = subprocess.check_output([LAKE, "env", exporter, module, "--", name], cwd=ROOT)
    before, line = original.rstrip(b"\n").rsplit(b"\n", 1)
    theorem = json.loads(line)["thm"]
    prefix = before + b"\n"

    def run(data):
        return subprocess.run(checker, input=data, capture_output=True, cwd=ROOT)

    full = checked_count(run(original))
    # A clean EOF immediately before the theorem is a valid smaller export.
    # This is why a successful nanoda exit by itself is insufficient.
    if checked_count(run(prefix)) != full - 1:
        raise SystemExit("Missing theorem control did not reduce the checked count")

    def reject(row, diagnostic):
        result = run(prefix + json.dumps(row).encode() + b"\n")
        if result.returncode <= 0 or diagnostic not in result.stderr:
            raise SystemExit(f"Expected rejection for {diagnostic!r}, got {result!r}")

    # The proposition itself cannot serve as a proof of that proposition.
    reject({"thm": {**theorem, "value": theorem["type"]}}, b"self.def_eq(u, v)")
    axiom = {key: theorem[key] for key in ("name", "levelParams", "type")}
    reject({"axiom": {**axiom, "isUnsafe": False}}, f'unpermitted axiom "{name}"'.encode())
    print("Controls passed for an omitted theorem, invalid proof and extra axiom.", flush=True)


def main():
    prefix = subprocess.check_output([LAKE, "env", "lean", "--print-prefix"], cwd=ROOT, text=True)
    tools = Path(prefix.strip()) / "bin"
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        config = work / "nanoda.json"
        config.write_text(json.dumps(CONFIG), encoding="ascii")
        checker = [tools / "nanoda_bin", config]
        controls(checker, tools / "leanexport")
        counts = work / "counts"
        with tempfile.TemporaryFile(dir=work) as stream:
            subprocess.run(
                [LAKE, "env", "lean", "-DwarningAsError=true", "--run", "scripts/export-proofs.lean", counts],
                cwd=ROOT, stdout=stream, check=True,
            )
            roots, expected = map(int, counts.read_text(encoding="ascii").split())
            stream.seek(0)
            actual = checked_count(subprocess.run(checker, stdin=stream, stdout=subprocess.PIPE, cwd=ROOT))
            if actual != expected:
                raise SystemExit(f"Exported {expected} declarations, nanoda checked {actual}")
            print(f"Nanoda checked {roots} theorem roots and their dependencies ({actual} declarations).")


if __name__ == "__main__":
    main()
