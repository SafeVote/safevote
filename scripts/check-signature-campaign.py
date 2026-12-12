"""Check a complete SIG-05 log produced by tests/test_sig.ts."""
import argparse
from pathlib import Path
import re
import sys


TARGETS = (
    "slh-dsa-sha2-128s",
    "slh-dsa-sha2-256s",
    "mldsa44-ecdsa-p256-sha256",
    "mldsa65-ecdsa-p256-sha512",
    "mldsa87-ecdsa-p384-sha512",
    "mldsa87-ecdsa-p521-sha512",
)
SUCCESS = "Lean gives every published answer, every known answer and agrees with Node."
HEADER = re.compile(r"Node v\S+ with OpenSSL \S+, seed [0-9]+")
COUNT = r"(?:0|[1-9][0-9]{0,2}(?:,[0-9]{3})*)"
SUMMARY = re.compile(
    rf"(?P<target>[a-z0-9-]+): 100,000 cases in [0-9]+\.[0-9] s, "
    rf"(?P<accepted>{COUNT}) accepted and (?P<refused>{COUNT}) refused by both, 0 differences"
)


def check(report):
    lines = report.splitlines()
    if not lines or not HEADER.fullmatch(lines[0]):
        raise ValueError("missing Node, OpenSSL and seed header")
    seen = set()
    for line in lines[1:]:
        if (line.startswith(("FAILED ", "NOT COMPARED WITH NODE ", "Lean gives every published answer."))
                or re.fullmatch(r"[0-9,]+ failures", line)):
            raise ValueError("runner reported a failure or skipped comparison")
        if line.startswith("Node "):
            raise ValueError("multiple campaign runs")
        if " cases in " not in line and " differences" not in line:
            continue
        match = SUMMARY.fullmatch(line)
        if not match:
            raise ValueError("invalid campaign summary: " + line)
        target = match["target"]
        if target not in TARGETS or target in seen:
            raise ValueError("unexpected or duplicate campaign: " + target)
        accepted, refused = (int(match[key].replace(",", "")) for key in ("accepted", "refused"))
        if accepted == 0 or refused == 0 or accepted + refused != 100_000:
            raise ValueError("incorrect verdict counts: " + target)
        seen.add(target)
    if missing := sorted(set(TARGETS) - seen):
        raise ValueError("missing campaigns: " + ", ".join(missing))
    if lines[-1] != SUCCESS or lines.count(SUCCESS) != 1:
        raise ValueError("missing or misplaced final success line")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path, help="raw combined stdout and stderr")
    args = parser.parse_args()
    try:
        check(args.report.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        print(error, file=sys.stderr)
        return 1
    print("Verified all six SIG-05 campaigns, 600,000 cases and zero differences.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
