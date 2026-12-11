# Linux arrivals with parallel signer preparation on both stores

On 11 December 2026, the Linux rehearsal offered 24 distinct ballots at
two-second intervals. SQLite completed all 24 casts and matching head reads
within 48 seconds. PostgreSQL 18.7 completed 21 within the window, one
during the drain and two on sequential retries after stale-head conflicts.
Both stores verified all 24 receipts and replayed the tracker order. The
runner used Node 24.24.0 on Linux x86-64. The poll and its children shared
two CPUs, 2 GiB of memory and a 512-task limit. The load driver and
PostgreSQL ran separately. [Job log](https://github.com/SafeVote/safevote/actions/runs/48839214699/job/150174264708)

| Measurement | SQLite baseline | SQLite repeat | PostgreSQL baseline | PostgreSQL repeat |
| --- | ---: | ---: | ---: | ---: |
| Completed within 48 seconds | 16 | 24 | 16 | 21 |
| Completed in drain | 1 | 0 | 0 | 1 |
| Drain time (ms) | 929.74 | 1.23 | 0.80 | 194.65 |
| Sequential retries (pending / stale head) | 7 / 0 | 0 / 0 | 7 / 1 | 0 / 2 |
| Scheduled reservation duration, p95 (ms) | 1,717.25 | 944.30 | 1,546.86 | 931.90 |
| Admission CPU (s) | 57.02 | 48.18 | 57.28 | 49.33 |
| Whole poll CPU through pre-shutdown read (s) | 77.66 | 65.49 | 78.08 | 66.43 |
| Whole poll peak memory (MiB) | 270.6 | 301.4 | 262.4 | 290.9 |

The admission interval includes sequential retries. It excludes the
later overload and recovery probes. Admission CPU throttling totaled
7.97 ms on SQLite and 17.57 ms on PostgreSQL. Both reported zero memory
and task limit events. The runs used fresh ballots on separate CI runners.
The native CLI SHA-256 was
`73c7f2bc08005fce24a9dbfb1cf83c7e53ae9ec0f46c895a331f426774a687c3`
on both stores in this run and
`ba072a1313bca519f52b2fa4a2bf194c30d390a3db76c808d84f27c109d67d97`
in the baseline. [Baseline measurements](../poll-48824228036/README.md)

## Time inside the 24 successful reservations

Elapsed seconds summed over scheduled winners and sequential retries.
In the baseline, the signer rechecked the entire proposal after reservation.
With parallel preparation, the signer checks the prior history before the
reservation. Only finishing that proposal enters the first row of the repeat.

| Stage | SQLite baseline | SQLite repeat | PostgreSQL baseline | PostgreSQL repeat |
| --- | ---: | ---: | ---: | ---: |
| Signer proposal work inside reservation | 22.684 | 1.116 | 22.249 | 1.099 |
| Prepare checkpoint | 1.318 | 0.966 | 1.197 | 0.905 |
| Intake signature | 1.313 | 0.965 | 1.211 | 0.958 |
| Verify checkpoint parts | 2.829 | 2.067 | 2.723 | 2.092 |
| Witness signature | 1.319 | 0.955 | 1.236 | 0.963 |
| Finish checkpoint | 1.763 | 1.292 | 1.693 | 1.315 |
| Confirm recording | 0.770 | 0.587 | 0.759 | 0.593 |
| Remaining elapsed time before retaining winner | 1.048 | 3.990 | 1.397 | 5.780 |
| Retained winner through acknowledgment | 0.129 | 0.320 | 0.472 | 0.876 |
| **Total reservation through acknowledgment** | **33.174** | **12.258** | **32.937** | **14.580** |

**Earlier PostgreSQL failure.** The previous repeat completed 22 SQLite
casts in-window. A PostgreSQL cast returned HTTP 500 during the scheduled
arrivals, and the driver stopped before producing a valid PostgreSQL
report. This run completed the same workload. Its revision added aggregate
error diagnostics on failure. The successful run supplies no error cause
for the earlier request. [Earlier run](../poll-48832375542/README.md)
and [diagnostic change](https://github.com/SafeVote/safevote/commit/2b8ff045409ebd40a5cfabecd94598b381ee86266ec024239a56a80541ade2ee)

**Remaining memory measurement.** The reports contain a lifetime cgroup
peak and sampled process-tree RSS peaks. Those peaks carry no journal
timestamps. For both stores on the same two-second workload, sample the
resident bytes of the independent proposal child and the poll's cgroup
memory while its checked history waits for reservation. Select `24-arrivals-pair` in the [container workflow](../../../.github/workflows/container.yml) to repeat both schedules on SQLite and PostgreSQL. Its report links aggregate memory to the journal stages and reads each winning proposal process at reservation. Align samples
with proposal-ready, committed reservation and proposal-finish times.
Compare that interval with the matching serial-proposal baseline to
measure how much additional memory is resident and for how long.

## Recheck the artifact

The ZIP SHA-256 was
`160851e88ea59fb0b19e6fd3bc4828e9721e48d6f1d7d4597e922bdea2efd636`,
matching the upload log and GitHub's artifact metadata. The two JSON files
are the original ZIP entries. [Artifact 16555800017](https://github.com/SafeVote/safevote/actions/runs/48839214699/artifacts/16555800017)

From the repository root, run the original accounting checks with Node 24.

```sh
(
  set -eu
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  git archive 2b8ff045 tests/check-poll-load.ts tests/helpers.ts tests/measure-poll-storage.ts \
    remote/format2/admission-files.ts remote/format2/stopped-sqlite.ts | tar -x -C "$tmp"
  for store in sqlite postgres; do
    node "$tmp/tests/check-poll-load.ts" "$store" 24-arrivals-2s \
      < "docs/measurements/poll-48839214699/$store.json"
  done
)
```
