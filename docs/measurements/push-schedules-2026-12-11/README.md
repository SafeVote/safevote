# Runner use and first failures across the December 11 push-schedule change

Five consecutive main-branch pushes under the former schedule used **27,889 allocated runner-seconds** (464 min 49 s). The next five used **9,164 seconds** (152 min 44 s), a 67.1% reduction in this sample. The change moved exhaustive model checks and reproducible builds to manual and nightly Full CI. Those two workflows accounted for 14,465 seconds of the 18,725-second difference. The measurement covers push-triggered work only. [Schedule change](https://github.com/SafeVote/safevote/commit/b99a5d207f6afecf49ea7ce76cdef100c1a7a8eaf1338bb096bd416174a64b24)

| Five pushes each | Workflow runs | Assigned jobs | Jobs without a runner | Median runner-seconds per push | Pushes with an observed failure |
| --- | ---: | ---: | ---: | ---: | ---: |
| Former schedule | 24 | 52 | 6 | 5,846 | 4 |
| Revised schedule | 17 | 35 | 2 | 1,448 | 1 |

Each row below gives wall-clock seconds from GitHub creating the earliest push workflow for the commit. A *censored* value is the elapsed time to the last assigned job ending on that push. It records how long the cohort observed the work without a failed step. A later push could cancel some jobs while other workflows on the original commit continued. [Per-run times, job IDs, durations and primary run links](runs.csv)

| Schedule | Commit | Runner-seconds | First failed step or end of observation |
| --- | --- | ---: | --- |
| Former | `4ff70f8b` | 7,907 | 560 s · core tests |
| Former | `0b54bc79` | 3,608 | 423 s · core tests |
| Former | `4df0871b` | 5,846 | 376 s · core tests |
| Former | `9d38eaf6` | 9,851 | 1,390 s · manifest comparison |
| Former | `8a3e9d97` | 677 | Censored at 148 s |
| Revised | `b99a5d20` | 2,308 | Censored at 496 s |
| Revised | `0c9e3d97` | 319 | Censored at 126 s |
| Revised | `5bfdb29e` | 1,448 | Censored at 285 s |
| Revised | `64256523` | 4,315 | 590 s · core tests |
| Revised | `86e6179b` | 774 | Censored at 125 s |

The same *Kernel replay and core tests* step caught an actual error on both schedules. The former three failed in `test_observer_native.ts` with `EPIPE` after 376–560 seconds (median 423). The revised one failed after 590 seconds when competing vault processes produced unexpected exit codes in `test_device_vault.ts`. All four emitted exit code 2 before a later cancellation. The other former failure was the Linux–macOS web manifest comparison, which exited 1. That check subsequently moved off the push path. [Former core failures at 560 s](https://github.com/SafeVote/safevote/actions/runs/48735170855/job/149813857521#step:15:1), [423 s](https://github.com/SafeVote/safevote/actions/runs/48736618114/job/149818644913#step:15:1), [376 s](https://github.com/SafeVote/safevote/actions/runs/48737760335/job/149822384801#step:15:1), [revised core failure](https://github.com/SafeVote/safevote/actions/runs/48742011849/job/149836411502#step:15:1), [manifest mismatch](https://github.com/SafeVote/safevote/actions/runs/48739204369/job/149834182840#step:8:1).

Twenty of 24 former workflow runs and all 17 revised runs eventually recorded cancellation. One cancelled job can already have found a defect. Conversely, a cancelled job with no failed step gives no evidence of how quickly later work would have failed. Different commits, push intervals, workflow paths, defects and cache states prevent attributing the observed latency difference to the schedule. The total omits subsequent nightly/manual work and cannot estimate the cost of completing all checks, billed minutes, or the effect of a cold versus warm cache on one commit.

## Reproduce

From this directory, use Python 3 and a GitHub CLI with read access to the repository's Actions history. The script queries completed historical jobs and starts no workflows.

```sh
python3 -IB measure.py > /tmp/safevote-push-runs.csv
diff -u runs.csv /tmp/safevote-push-runs.csv
```

The query selects main-branch `push` workflows created from 07:17:57 through 08:18:59 UTC on December 11, 2026, inclusive. The five successive push SHAs on either side of the schedule change define the sample. All 41 runs used attempt 1. Parallel jobs each contribute their whole `completed_at − started_at` interval when GitHub assigned a nonzero runner ID. Runner-seconds include setup, tests and cleanup. Eight unassigned jobs contribute zero even when they carry queued timestamps. These are unweighted seconds across hosted Linux and macOS, including work already done on cancelled jobs.

For failure latency the script takes the earliest step `completed_at` whose conclusion was `failure` on any assigned job for that push. GitHub timestamps resolve to seconds. The starting timestamp is a proxy for the push event and includes queue time after workflow creation. The step end records when GitHub marked the failure. An error line can appear earlier. The CSV retains the observed run conclusion separately and the `job_seconds` column lists each assigned job ID and duration. [Workflow-run REST API](https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-repository), [attempt-specific jobs REST API](https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run-attempt).
