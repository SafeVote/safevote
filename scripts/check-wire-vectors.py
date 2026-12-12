"""Replay the Lean component cases and compare their verdicts with §12.1."""
import argparse
from collections import defaultdict
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
SPEC = ROOT / "docs/spec"
REPORT = SPEC / "refusal-vectors.md"


def registry(text):
    table = text.partition("## 12.1 Refusal-code registry")[2].partition("### Reasons on decisions")[0]
    codes = re.findall(r"^\| `([a-z0-9.-]+)` \|", table, re.M)
    if not codes or len(set(codes)) != len(codes):
        raise ValueError("empty or duplicate §12.1 registry")
    return codes


def report(output, codes, suites):
    lines = output.splitlines()
    if lines[:len(codes)] != ["registry\t" + code for code in codes]:
        raise ValueError("Lean and §12.1 registries differ")
    current = None
    visited = set()
    names = set()
    controls = defaultdict(list)
    rejected = defaultdict(list)
    groups = defaultdict(set)
    for line in lines[len(codes):]:
        fields = line.split("\t")
        if len(fields) == 2 and fields[0] == "suite":
            current = fields[1]
            if current in visited or current not in suites:
                raise ValueError(f"unknown or repeated suite {current}")
            visited.add(current)
            continue
        if current is None or len(fields) != 3 or fields[0] != "wire":
            raise ValueError(f"unexpected event {line!r}")
        _, name, verdict = fields
        if not re.fullmatch(r"[a-z0-9-]+\.[a-z0-9-]+", name) or (current, name) in names:
            raise ValueError(f"invalid or repeated case {current}/{name}")
        names.add((current, name))
        group = name.split(".")[0]
        groups[current, group].add(verdict == "ok")
        if verdict == "ok":
            controls[current].append(name)
        elif verdict in codes:
            rejected[verdict].append(f"[`{name}`](../../tests/WireVectors/{current}.lean)")
        else:
            raise ValueError(f"unregistered refusal {verdict}")
    for (suite, group), outcomes in groups.items():
        if len(outcomes) != 2:
            raise ValueError(f"{suite}/{group} needs both a control and a refusal")
    if set(controls) != suites or not suites:
        raise ValueError(f"missing or empty suite {sorted(suites - set(controls))}")

    n = sum(map(len, controls.values()))
    rows = [
        "# Refusal codes exercised by Lean", "",
        f"Lean accepted {n} controls and refused {len(names) - n} cases across {len(suites)} suites. "
        f"The refusals exercise {len(rejected)} of {len(codes)} codes in [§12.1](12-verification.md#121-refusal-code-registry).",
        "",
        "Run `make wire-vectors` to replay the cases. Each link opens the test that checks the exact verdict. "
        "The [chapter 14 plan](14-test-vectors.md#conformance-plan) also requires complete records and site checks.",
        "",
        "| Registered code | Refused cases |", "| --- | --- |",
    ]
    for code in codes:
        cases = ", ".join(rejected[code]) or "**Missing**"
        rows.append(f"| `{code}` | {cases} |")
    rows.extend(["", "## Accepted controls", "",
                 "Match a case to its controls by suite and the name before the dot.", "",
                 "| Suite | Accepted cases |", "| --- | --- |"])
    for suite, names in sorted(controls.items()):
        cases = ", ".join(f"`{name}`" for name in names)
        rows.append(f"| [{suite}](../../tests/WireVectors/{suite}.lean) | {cases} |")
    return "\n".join(rows) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="update the tracked report for review")
    args = parser.parse_args()
    codes = registry((SPEC / "12-verification.md").read_text(encoding="utf-8"))
    suites = {p.stem for p in (ROOT / "tests/WireVectors").glob("*.lean") if p.stem != "Check"}
    output = subprocess.check_output([str(ROOT / ".lake/build/bin/test-wire-vectors")], cwd=ROOT, text=True)
    result = report(output, codes, suites)
    if args.write:
        REPORT.write_text(result, encoding="utf-8")
    elif result != REPORT.read_text(encoding="utf-8"):
        raise SystemExit("Refusal coverage changed. Review the cases and regenerate docs/spec/refusal-vectors.md.")
    print(result.splitlines()[2])


if __name__ == "__main__":
    try:
        main()
    except ValueError as error:
        raise SystemExit(str(error)) from None
