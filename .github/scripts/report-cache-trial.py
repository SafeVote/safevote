"""Report hosted job time, excluding queue, for two successful exact-cache arms."""
import json
import os
import re
import sys
from datetime import datetime


def seconds(step):
    start, end = (datetime.fromisoformat(step[k].replace("Z", "+00:00"))
                  for k in ("started_at", "completed_at"))
    duration = (end - start).total_seconds()
    if duration < 0:
        raise ValueError("Invalid runner timestamps")
    return duration


def report(records, jobs, sha, run, attempt):
    durations = {}
    phases = ("Restore the pinned Lean toolchain", "Install checked elan and validate or install Lean",
              "Restore the matching Lake build", "Build the shared executables", "Kernel replay and core tests")
    cold_only = ("Build and verify the standard CLI without npm or legacy code",
                 "Save the checked toolchain", "Save the shared Lake build")
    prefix = f"core-trial-{run}-{attempt}-"
    for arm in ("cold", "warm"):
        record = records[arm]
        if (record["arm"] != arm or record["sha"] != sha or not record["image"]
                or not re.fullmatch(r"[0-9a-f]{64}", record["cli"])
                or not record["toolchain"].startswith(prefix + "pinned-lean-v1-")
                or not record["lake"].startswith(prefix + "lake-build-v1-")):
            raise ValueError("Wrong candidate or cache record")
        (job,) = [j for j in jobs if j["name"] == arm + " / Lean / core"]
        if job["conclusion"] != "success" or job["head_sha"] != sha:
            raise ValueError("Core job did not complete successfully for the candidate")
        steps = {s["name"]: s for s in job["steps"]}
        for name in phases + ("Replay the signed election with the standalone TypeScript client",):
            if steps[name]["conclusion"] != "success":
                raise ValueError("Expected successful step: " + name)
        for name in cold_only:
            if steps[name]["conclusion"] != ("success" if arm == "cold" else "skipped"):
                raise ValueError("Wrong cache path for " + name)
        durations[arm] = [seconds(job)] + [seconds(steps[n]) for n in phases]
        if arm == "cold":
            durations[arm].extend(seconds(steps[n]) for n in cold_only)
    for k in ("cli", "image", "toolchain", "lake"):
        if records["cold"][k] != records["warm"][k]:
            raise ValueError("Cold and warm arms differ in " + k)
    r = records["warm"]
    lines = [f"Core cache comparison at `{sha}`, runner image `{r['image']}`.",
             f"Verified CLI SHA-256 `{r['cli']}`.",
             f"Cold missed and warm exactly restored `{r['toolchain']}` and `{r['lake']}`.",
             "", "| Runner minutes | Cold | Warm |", "| --- | ---: | ---: |"]
    for i, name in enumerate(("Whole core job",) + phases):
        lines.append(f"| {name} | {durations['cold'][i]/60:.2f} | {durations['warm'][i]/60:.2f} |")
    for i, name in enumerate(cold_only, start=len(phases) + 1):
        lines.append(f"| {name} | {durations['cold'][i]/60:.2f} | — |")
    lines.append("\nJob time includes setup, tests and cleanup. Cold also seeds the two caches. "
                 "Queue time and this reporting job are excluded. Selected steps are parts of the total.")
    return "\n".join(lines)


if __name__ == "__main__":
    env = os.environ
    records = {arm: json.loads(env[arm.upper() + "_RECORD"]) for arm in ("cold", "warm")}
    print(report(records, json.load(sys.stdin)["jobs"], env["GITHUB_SHA"],
                 env["GITHUB_RUN_ID"], env["GITHUB_RUN_ATTEMPT"]))
