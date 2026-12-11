"""Build a temporary profiling CLI from the current Lake outputs, then run its driver."""
from collections import defaultdict
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
BUILD = ROOT / ".lake/build"
BIN = BUILD / "bin/safevote"
MODULES = BUILD / "ir/SafeVote/Format2"
# The driver checks dynamic counts for every phase on both kinds of request.
PROBES = {
    "prior": ("AdmissionReport", "AdmissionReport_verify"),
    "timeline": ("DefinitionTimeline", "DefinitionTimeline_verifyRows"),
    "extension": ("DefinitionTimeline", "DefinitionTimeline_verifyAppend___redArg"),
    "ceremony": ("Ceremony", "Ceremony_replay___redArg"),
    "roster": ("RollEvidence", "Roll_audit"),
    "index": ("AccountIndex", "Audit_AccountIndex_build"),
    "changes": ("RollAmendment", "RollAmendment_verifyAll"),
    "scan": ("AmendedScan", "AmendedScan_scan___redArg"),
    "ballot": ("Submission", "Submission_validate___redArg"),
    "replacement": ("Reissue", "Reissue_validate___redArg"),
    "confirm": ("Recording", "Recording_confirm___redArg"),
    "assemble": ("AdmissionAppend", "AdmissionAppend_assemble___redArg"),
    "proposal": ("Submission", "Submission_proposalFor"),
}


def instrument(source, name, index):
    # Match a definition, never a prototype, wrapper or similarly named specialization.
    symbol = "lp_safevote_SafeVote_Format2_" + name
    pattern = r"^LEAN_EXPORT lean_object\* " + re.escape(symbol) + r"\([a-zA-Z0-9_*, ]*\)\{$"
    changed, n = re.subn(pattern, lambda m: m[0] + f"\nSV_MEASURE({index});", source,
                         flags=re.MULTILINE)
    if n != 1:
        raise ValueError(f"expected one generated definition for {symbol}, got {n}")
    return changed


def build(folder):
    # Use the pinned compiler and ordinary link inputs. All modified sources,
    # object files, probes and the second executable live under folder.
    prefix = Path(subprocess.check_output(["lean", "--print-prefix"], text=True).strip())
    inputs = [json.loads(line) for line in BIN.with_suffix(".rsp").read_text().splitlines()]
    by_module = defaultdict(list)
    for i, (module, symbol) in enumerate(PROBES.values()):
        by_module[module].append((symbol, i))
    for module, probes in by_module.items():
        source = (MODULES / f"{module}.c").read_text()
        for symbol, i in probes:
            source = instrument(source, symbol, i)
        original = str(MODULES / f"{module}.c.o.export")
        if inputs.count(original) != 1:
            raise ValueError(f"expected one Lake object for {module}")
        src, obj = folder / f"{module}.c", folder / f"{module}.o"
        src.write_text(source)
        subprocess.run([prefix / "bin/leanc", "-O3", "-DNDEBUG", "-DLEAN_EXPORTING",
                        "-include", HERE / "probe.h", "-c", src, "-o", obj], check=True)
        inputs[inputs.index(original)] = str(obj)
    names = ", ".join(map(json.dumps, PROBES))
    (folder / "names.h").write_text("static const char *const names[] = {" + names + "};\n")
    timer = folder / "probe.o"
    subprocess.run(["cc", "-std=c11", "-O3", "-Wall", "-Wextra", "-Werror", "-I", folder,
                    "-c", HERE / "probe.c", "-o", timer], check=True)
    out = folder / "measure"
    # Match Lake's pinned Darwin deployment target instead of the host SDK.
    env = os.environ.copy()
    if sys.platform == "darwin":
        env["MACOSX_DEPLOYMENT_TARGET"] = "99.0"
    subprocess.run([prefix / "bin/clang", "-o", out, timer, *inputs], check=True, env=env)
    return out


if __name__ == "__main__":
    os.chdir(ROOT)
    if sys.argv[1:] not in ([], ["--long"]):
        raise SystemExit("usage: python3 -IB scripts/append-profile/build.py [--long]")
    subprocess.run(["lake", "build", "safevote"], check=True, stdout=sys.stderr)
    with TemporaryDirectory() as tmp:
        subprocess.run(["node", "tests/profile-append.ts", BIN, build(Path(tmp)), *sys.argv[1:]],
                       check=True)
