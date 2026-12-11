"""Summarize the six measured Linux browser workloads from make wasm-hacl-pairs."""
import json
import os
from pathlib import Path
import platform
import re
from statistics import median
import subprocess
import sys


def command(*args):
    return subprocess.check_output(args, text=True).strip()


def checked_runs(directory):
    current = [json.loads(line) for line in (directory / "benchmark.log").read_text().splitlines()
               if line.startswith('{"engine":')]
    operations = {"draft", "tally", "districts"}
    engines = {"chromium", "webkit"}
    if len(current) != 6 or {(r["engine"], r["fixture"]) for r in current} != {
            (e, o) for e in engines for o in operations}:
        raise ValueError("expected six complete browser/workload reports")
    earlier = Path("docs/measurements")
    base = json.loads((earlier / "format2-hacl-2026-12-10.json").read_text())
    mixed = json.loads((earlier / "tally-mixed-styles.json").read_text())
    loaded = {(r["engine"], "tally" if r["kind"] == "format2" else "draft"): r["medianMs"]
              for r in base["runs"]}
    loaded.update({(r["engine"], "districts"): r["medianMs"] for r in mixed["runs"]})
    pinned = {}
    for run in current:
        op = run["fixture"]
        backend = run["kind"]
        if backend != ("draft" if op == "draft" else "format2") or not run["browserVersion"]:
            raise ValueError("wrong module or missing browser version")
        hashes = {"hacl": run["haclSha256"], "portable": run["portableSha256"], "packet": run["evidenceSha256"]}
        if op == "draft":
            hashes.update(review=run["reviewSha256"], submission=run["submissionSha256"])
        else:
            if run["nativeMatch"] is not True:
                raise ValueError("native tally mismatch")
            hashes["report"] = run["nativeReportSha256"]
        for label, digest in hashes.items():
            key = (backend if label in ("hacl", "portable") else op, label)
            if not re.fullmatch("[0-9a-f]{64}", digest) or pinned.setdefault(key, digest) != digest:
                raise ValueError("invalid or inconsistent SHA-256: " + str(key))
        if hashes["hacl"] == hashes["portable"]:
            raise ValueError("identical backend modules")
        samples = run["samples"]
        if [s["order"] for s in samples] != [["portable", "hacl"], ["hacl", "portable"]] * 2:
            raise ValueError("expected four alternating pairs")
        for name in ("hacl", "portable"):
            times = [s[name + "Ms"] for s in samples]
            if not all(type(t) is int and t > 0 for t in times) or median(times) != run["medianMs"][name]:
                raise ValueError("invalid sample or median")
        statuses = [s["host"]["status"] for s in samples]
        if any(s not in ("quiet", "busy", "unsupported") for s in statuses):
            raise ValueError("unknown host status")
        now, previous = run["medianMs"], loaded[(run["engine"], op)]
        run["loadedMacMedianMs"] = previous
        run["quietPairs"] = statuses.count("quiet")
        if "unsupported" in statuses:
            verdict = "unsupported host observation"
        elif "busy" in statuses:
            verdict = "busy before one or more pairs"
        else:
            def direction(sample):
                return (sample["hacl"] > sample["portable"]) - (sample["hacl"] < sample["portable"])
            verdict = "same median direction" if direction(now) == direction(previous) else "different median direction"
        run["comparison"] = verdict
    return current


def summary(directory):
    current = checked_runs(directory)
    cpu = Path("/proc/cpuinfo").read_text().splitlines()
    return {"commit": command("git", "rev-parse", "HEAD"),
            "runId": os.environ["GITHUB_RUN_ID"], "attempt": os.environ["GITHUB_RUN_ATTEMPT"],
            "runnerEnvironment": os.environ["RUNNER_ENVIRONMENT"], "imageOS": os.getenv("ImageOS"),
            "imageVersion": os.getenv("ImageVersion"), "os": platform.platform(),
            "cpu": next((line.split(":", 1)[1].strip() for line in cpu if line.startswith("model name")), None),
            "node": command("node", "--version"), "lean": command("lake", "env", "lean", "--version"),
            "runs": current}


if __name__ == "__main__":
    directory = Path(sys.argv[1])
    data = summary(directory)
    (directory / "report.json").write_text(json.dumps(data, indent=2) + "\n")
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as out:
        print("## Signed browser measurements\n", file=out)
        print(f"Commit `{data['commit']}`. Each time includes worker startup. "
              "Host readings cover the guest before each pair.\n", file=out)
        print("| Engine | Workload | Quiet pairs | Portable median ms | HACL* median ms | Compared with the loaded Mac |", file=out)
        print("| --- | --- | ---: | ---: | ---: | --- |", file=out)
        for r in data["runs"]:
            m = r["medianMs"]
            print(f"| {r['engine']} {r['browserVersion']} | {r['fixture']} | {r['quietPairs']}/4 | "
                  f"{m['portable']} | {m['hacl']} | {r['comparison']} |", file=out)
