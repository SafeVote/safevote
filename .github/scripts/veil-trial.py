"""Execute and compare the same tagged SafeVote model groups on six hosted runners."""
import argparse
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[2]
QUINT = ROOT / "specs/node_modules/@informalsystems/quint/dist/src/cli.js"
PROBE = Path(__file__).with_name("veil-trial.qnt")


def environment(work):
    # Keep the checkout and the evaluator's private Elan out of the normal home.
    # In particular, specs/check.ts adds the process home's .elan/bin to PATH.
    return {**os.environ, "HOME": str(work), "CFFIXED_USER_HOME": str(work),
            "QUINT_HOME": str(work / ".quint"), "PATH": os.pathsep.join(
                [str(Path(shutil.which("node")).resolve().parent), "/usr/bin", "/bin"]),
            "LC_ALL": "C"}


def checker(work, env):
    cli = [shutil.which("node"), QUINT]
    # 'status' is read-only. A missing/corrupted build must fail before verify
    # has a chance to go online or rebuild it.
    subprocess.run([*cli, "veil", "status"], cwd=ROOT / "specs", env=env, check=True)
    run = [*cli, "verify", PROBE, "--backend", "veil", "--main", "checkerProbe", "--invariants"]
    for invariant, status, message in (("within", 0, ("No violation found", "Explored 2 states")),
                                       ("staysZero", 1, ("found a counterexample", "[State 1] { count: 1 }"))):
        result = subprocess.run([*run, invariant], env=env, cwd=work, text=True,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=300)
        if (result.returncode != status or any(m not in result.stdout for m in message)):
            raise ValueError(f"Checker did not give the expected {invariant} result:\n{result.stdout}")


def install(work):
    # Same preparation for the producer and each fresh group. Only the
    # downloaded npm tools from the committed specs lock are already staged.
    work.mkdir(mode=0o700)
    env = environment(work)
    if shutil.which("elan", path=env["PATH"]):
        raise ValueError("Fresh trial requires Quint to install its own Elan")
    subprocess.run([shutil.which("node"), QUINT, "veil", "install"], cwd=ROOT / "specs",
                   env=env, check=True)
    checker(work, env)


def hash_file(path):
    digest = hashlib.sha256()
    with path.open("rb") as src:
        for block in iter(lambda: src.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def restore(work, archive, digest):
    # The digest comes from the producer job output, separately from the artifact.
    if not re.fullmatch(r"[0-9a-f]{64}", digest) or hash_file(archive) != digest:
        raise ValueError("Wrong checker archive digest")
    work.mkdir(mode=0o700)
    subprocess.run(["tar", "--zstd", "-xf", archive, "-C", work], check=True)
    checker(work, environment(work))


def coverage(log):
    entries = []
    lines = log.splitlines()
    if not lines or lines[-1] != "Every check gave the expected outcome":
        raise ValueError("Incomplete model group")
    for line in lines[:-1]:
        match = re.fullmatch(r"ok    (.+) \((?:(\d+) states, )?\d+ s\)", line)
        if not match:
            raise ValueError(f"Unrecognized model outcome: {line}")
        entries.append([match[1], int(match[2]) if match[2] else None])
    if not entries or not any(name.startswith("every state of ") for name, _ in entries):
        raise ValueError("Expected exhaustive model checks")
    return entries


def group(work, n, output, arm, archive_digest):
    cmd = [shutil.which("node"), ROOT / "specs/check.ts", "verify", f"--group={n}"]
    start = time.monotonic()
    result = subprocess.run(cmd, env=environment(work), cwd=ROOT, text=True,
                            stdout=subprocess.PIPE)
    print(result.stdout, flush=True)
    result.check_returncode()
    record = {"group": n, "arm": arm, "commit": os.environ["GITHUB_SHA"],
              "image": os.environ["ImageVersion"], "comparedArchive": archive_digest,
              "seconds": time.monotonic() - start, "coverage": coverage(result.stdout)}
    output.write_text(json.dumps(record, indent=2) + "\n")


def minutes(job):
    if job["conclusion"] != "success":
        raise ValueError(f"Unsuccessful job: {job['name']}")
    return (datetime.fromisoformat(job["completed_at"].replace("Z", "+00:00")) -
            datetime.fromisoformat(job["started_at"].replace("Z", "+00:00"))).total_seconds() / 60


def report(records, jobs, commit, image, digest):
    rows = {}
    for r in records:
        key = r["group"], r["arm"]
        if (r["commit"] != commit or r["image"] != image or r["comparedArchive"] != digest
                or key in rows or not r["coverage"]):
            raise ValueError("Mismatched or duplicate measurement")
        rows[key] = r
    if set(rows) != {(n, a) for n in range(1, 4) for a in ("fresh", "restored")}:
        raise ValueError("Expected exactly six group measurements")
    by_name = {j["name"]: j for j in jobs}
    print(f"Commit `{commit}`, Ubuntu image `{image}`, checker archive `{digest}`.\n")
    print("| Group | Checked outcomes | Fresh check seconds | Restored check seconds | Fresh runner minutes | Restored runner minutes |")
    print("| --- | ---: | ---: | ---: | ---: | ---: |")
    for n in range(1, 4):
        fresh, restored = rows[n, "fresh"], rows[n, "restored"]
        if fresh["coverage"] != restored["coverage"]:
            raise ValueError(f"Group {n} covered different checks or state counts")
        a, b = (minutes(by_name[f"{arm} group {n}"]) for arm in ("fresh", "restored"))
        print(f"| {n} | {len(fresh['coverage'])} | {fresh['seconds']:.1f} | {restored['seconds']:.1f} | {a:.2f} | {b:.2f} |")
    print(f"\nBuilding and transferring the reusable checker cost another {minutes(by_name['Build the checker']):.2f} runner minutes.")
    print("Runner time covers job startup through completion, including installation or artifact transfer. Queue and reporting time are excluded.")


def main():
    cli = argparse.ArgumentParser()
    commands = cli.add_subparsers(dest="action", required=True)
    new = commands.add_parser("install")
    new.add_argument("work", type=Path)
    copy = commands.add_parser("restore")
    copy.add_argument("work", type=Path)
    copy.add_argument("archive", type=Path)
    copy.add_argument("digest")
    run = commands.add_parser("group")
    run.add_argument("work", type=Path)
    run.add_argument("group", type=int, choices=(1, 2, 3))
    run.add_argument("output", type=Path)
    run.add_argument("arm", choices=("fresh", "restored"))
    run.add_argument("digest")
    comparison = commands.add_parser("report")
    comparison.add_argument("directory", type=Path)
    comparison.add_argument("digest")
    comparison.add_argument("image")
    args = cli.parse_args()
    if args.action == "install":
        install(args.work)
    elif args.action == "restore":
        restore(args.work, args.archive, args.digest)
    elif args.action == "group":
        group(args.work, args.group, args.output, args.arm, args.digest)
    else:
        records = [json.loads(p.read_text()) for p in args.directory.glob("*.json")]
        report(records, json.load(sys.stdin)["jobs"], os.environ["GITHUB_SHA"],
               args.image, args.digest)


if __name__ == "__main__":
    main()
