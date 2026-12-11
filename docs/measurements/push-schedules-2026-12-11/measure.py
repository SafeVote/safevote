"""Rebuild runs.csv from GitHub Actions REST timestamps (standard library + gh)."""
import argparse
import csv
import json
import subprocess
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path

START = "2026-12-11T07:17:57Z"
END = "2026-12-11T08:18:59Z"
API = "repos/SafeVote/safevote/actions/runs"
FIELDS = ("push", "sha", "workflow", "run_url", "attempt", "created", "conclusion",
          "assigned", "unassigned", "runner_seconds", "last_job_end", "first_failure_end",
          "failed_job", "failed_step", "failed_step_name", "job_seconds")

def api(path):
    return json.loads(subprocess.check_output(["gh", "api", path]))

def seconds(start, end):
    def stamp(s):
        return datetime.fromisoformat(s.replace("Z", "+00:00"))
    return int((stamp(end) - stamp(start)).total_seconds())

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, help="runs.json plus one attempt-1 jobs file per numeric run ID")
    cache = parser.parse_args().cache
    query = f"?event=push&branch=main&created={START}..{END}&per_page=100"
    listing = json.loads((cache / "runs.json").read_text()) if cache else api(API + query)
    if not cache:
        assert listing["total_count"] == len(listing["workflow_runs"])
    runs = sorted((r for r in listing["workflow_runs"] if r["event"] == "push"
                   and r["head_branch"] == "main" and START <= r["created_at"] <= END),
                  key=lambda r: (r["created_at"], r["id"]))
    groups = defaultdict(list)
    for run in runs:
        groups[run["head_sha"]].append(run)
    assert len(runs) == 41 and len(groups) == 10 and list(groups)[5].startswith("b99a5d20")

    writer = csv.DictWriter(sys.stdout, fieldnames=FIELDS, lineterminator="\n")
    writer.writeheader()
    for push, (sha, rs) in enumerate(groups.items(), 1):
        start = min(r["created_at"] for r in rs)
        totals, ends, failed = [], [], []
        for run in rs:
            rid = run["id"]
            attempt = f"{API}/{rid}/attempts/1"
            if run["run_attempt"] != 1:
                assert not cache
                run = api(attempt)
            payload = json.loads((cache / str(rid)).read_text()) if cache else api(attempt + "/jobs?per_page=100")
            jobs = sorted(payload["jobs"], key=lambda j: j["id"])
            assert len(jobs) == payload["total_count"] and all(
                j["run_id"] == rid and j["run_attempt"] == 1 and j["head_sha"] == sha
                and j["status"] == "completed" for j in jobs)
            assigned = [j for j in jobs if j["runner_id"]]
            times = [seconds(j["started_at"], j["completed_at"]) for j in assigned]
            assert all(t >= 0 for t in times)
            failures = sorted((s["completed_at"], j["id"], s["number"], s["name"])
                              for j in assigned for s in j["steps"] if s["conclusion"] == "failure")
            fail_end, fail_job, fail_step, fail_name = failures[0] if failures else ("", "", "", "")
            last_end = max((j["completed_at"] for j in assigned), default="")
            writer.writerow(dict(push=push, sha=sha, workflow=run["name"], run_url=run["html_url"],
                attempt=1, created=run["created_at"], conclusion=run["conclusion"],
                assigned=len(assigned), unassigned=len(jobs)-len(assigned), runner_seconds=sum(times),
                last_job_end=last_end, first_failure_end=fail_end, failed_job=fail_job,
                failed_step=fail_step, failed_step_name=fail_name,
                job_seconds=" ".join(f"{j['id']}={t}" for j, t in zip(assigned, times))))
            totals.extend(times)
            if last_end:
                ends.append(last_end)
            if fail_end:
                failed.append(fail_end)
        delay = seconds(start, min(failed) if failed else max(ends))
        print(push, sha[:8], len(rs), len(totals), sum(totals), "failed" if failed else "censored",
              delay, file=sys.stderr)

if __name__ == "__main__":
    main()
