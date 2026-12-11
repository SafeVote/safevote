# Serial and parallel signer preparation on Linux

Parallel preparation completed 22 of 24 casts and their matching head reads within 48 seconds on each store. Serial preparation completed 16 on each. All four runs ultimately verified 24 receipts and replayed the expected tracker order. Each run offered 24 distinct ballots at two-second intervals. [Job log](https://github.com/SafeVote/safevote/actions/runs/48846617756/job/150200672573)

## Admissions and reservation timing

| Measurement | SQLite serial | SQLite parallel | PostgreSQL serial | PostgreSQL parallel |
| --- | ---: | ---: | ---: | ---: |
| Completed within 48 s | 16 | 22 | 16 | 22 |
| Completed during drain | 1 | 1 | 1 | 0 |
| Drain duration (ms) | 759.16 | 56.48 | 821.93 | 1.18 |
| Sequential retries after pending / stale conflicts | 4 / 3 | 1 / 0 | 5 / 2 | 0 / 2 |
| Scheduled wins, including drain | 17 | 23 | 17 | 22 |
| Signer ready to committed reservation, sum (ms) | 53.74 | 1,166.93 | 189.63 | 1,304.66 |
| Signer ready to committed reservation, mean per scheduled win (ms) | 3.16 | 50.74 | 11.15 | 59.30 |
| Committed reservation to acknowledgment, p50 / p95 (ms) | 447.59 / 526.45 | 452.26 / 536.33 | 474.85 / 553.08 | 483.24 / 501.52 |
| Committed reservation to acknowledgment, sum (s) | 7.743 | 10.716 | 8.230 | 10.596 |
| Of which, retained winner to acknowledgment (s) | 0.079 | 0.114 | 0.276 | 0.413 |
| Poll CPU during admission, including sequential retries (s) | 59.84 | 59.00 | 60.89 | 59.27 |

The recorder and signer ran their own verified proposal in both arms. The benchmark serial control started the signer after the recorder's proposal verified. The parallel control started both together. Both waited for a committed reservation before giving ballot bytes to the signer. The wait and reservation statistics cover scheduled wins only. Sequential retries account for the remaining verified receipts. The parallel arms held more successful reservations during the schedule, so their larger summed reservation times cover more ballots. [Scheduling control](../../../tests/measure-proposal-child.ts) and [journal observations](../../../tests/measure-poll-slots.ts)

## Memory at the wait

The live independent proposal process occupied roughly 73–82 MiB at reservation across all four arms. While parallel preparation increased its mean ready-to-reservation wait on both stores, its observed RSS range overlapped the serial range. RSS was read once per scheduled winning process, immediately after the journal's reservation write, from the identified child's Linux process status.

| Measurement | SQLite serial | SQLite parallel | PostgreSQL serial | PostgreSQL parallel |
| --- | ---: | ---: | ---: | ---: |
| Signer child RSS at reservation, min–max (MiB) | 74.57–81.73 | 73.05–81.67 | 74.52–81.71 | 73.95–81.93 |
| Lifetime poll cgroup peak through pre-shutdown read (MiB) | 276.23 | 296.67 | 250.22 | 289.69 |

The following cells show sample count and min–max poll cgroup memory in MiB. Each read is assigned to its phase using the journal's monotonic timestamps. The cgroup includes the supervisor, its children and concurrent requests. PostgreSQL and the load driver run separately.

| Phase of the scheduled run | SQLite serial | SQLite parallel | PostgreSQL serial | PostgreSQL parallel |
| --- | ---: | ---: | ---: | ---: |
| Outside a committed reservation | 810 (65.71–152.41) | 712 (57.72–130.86) | 801 (56.45–141.94) | 720 (56.17–124.95) |
| Reservation to start of note confirmation | 135 (90.62–151.82) | 178 (86.93–129.04) | 133 (78.93–140.26) | 170 (84.39–122.52) |
| Confirmation to retained winner | 10 (68.97–121.14) | 24 (69.61–110.27) | 16 (56.11–113.75) | 20 (69.33–102.79) |
| Retained winner to acknowledgment | 2 (74.21–74.59) | 1 (64.02) | 3 (58.47–65.95) | 5 (69.67–80.73) |
| Read crossed a phase boundary | 2 (67.96–107.64) | 0 | 1 (68.39) | 0 |

The lifetime cgroup peak rose by 20.44 MiB on SQLite and 39.47 MiB on PostgreSQL with parallel preparation. The sampled maximum while the reservation waited for the note fell on both stores. The lifetime peak has no journal timestamp. Discrete samples can miss brief peaks, and child RSS can include shared pages. These observations do not identify the incremental memory charged to a single child or how much memory it used at every instant of its wait. This is one pair per store, with fresh election keys and ballots in each arm. A [later regression](../poll-48832375542/README.md) reproduced a PostgreSQL HTTP 500 on the earlier revision when a second cast arrived during acknowledgement.

## Environment and recheck

All four arms used the same Linux x86-64 runner, Node 24.24.0 and native CLI SHA-256 `52800898d95ad34da4ddc59695efbb882308677294865d75b811eae1c47141a5`. SQLite ran serial first, then parallel. PostgreSQL 18.7 ran parallel first, then serial. Each poll cgroup had two CPUs, 2 GiB of memory and a 512-task limit. No arm recorded a memory-limit, OOM or task-limit event. Each signed opening was 190,374 bytes and each final voting history was 388,735 bytes. [Workflow at the measured revision](https://github.com/SafeVote/safevote/blob/6e8d1f3df63c18292064834a609dced74c2997896ceed9551a166e320944412b/.github/workflows/container.yml)

The four JSON files are the unmodified entries of the 7,725-byte artifact. Its SHA-256, `6982610ae7b0a294e93716c6841bcc08535e7cb2ab33c1ddb98058d6bb155ae2`, matched the upload log and GitHub's artifact metadata. With the measurements present at the path below, the paired validator checks each arm and the match between them. [Original artifact](https://github.com/SafeVote/safevote/actions/runs/48846617756/artifacts/16558834976)

```sh
set -e
dir=docs/measurements/poll-48846617756
for store in sqlite postgres; do
  node tests/check-poll-load.ts "$store" 24-arrivals-pair \
    "$dir/serial-$store.json" "$dir/parallel-$store.json"
done
```
