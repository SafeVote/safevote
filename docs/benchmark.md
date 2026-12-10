# Encrypted ballot benchmark

The [benchmark](../scripts/benchmark.ts) measures a complete local [`sv-box-1` election](box-wire.md) with fresh voting credentials, encrypted returns, replacements, a witnessed close and two recounts. The default run uses four voters. The first two each vote again. Each return contains seven encrypted selections across two contests, including the explicit blank options.

## Run it

From the repository root, use `make benchmark` to build the Lean executable and run the default workload. With the executable built, run the script directly to capture the JSON report or change the workload.

```sh
node scripts/benchmark.ts > /tmp/safevote-benchmark.json
node scripts/benchmark.ts --voters 8 --replacements 2
node scripts/benchmark.ts --voters 1 --replacements 0
```

`--voters N` creates N distinct encrypted key files. `--replacements K` tells the first K voters to submit a second revision, after everyone has voted once. K ranges from zero to N and defaults to half of N rounded up. The script holds signed packets in memory to isolate intake timing, so increase the workload gradually. It creates a fresh temporary directory and removes it on completion or a caught failure. The report contains aggregate measurements and the verifier binary digest. It contains no keys, ballots or receipt identifiers.

The selection schedule is deterministic. In contest j, zero-based voter i chooses option `(i + j + revision - 1) mod contestWidth`. A replacement changes the choice in each contest. Keys, ballot randomness and signatures are fresh on every run. The script checks every ticket against the submitted packet and slot, derives expected totals from the schedule and requires both recounts to agree on the complete result, including the first ticket’s status. A failed check stops the run before it prints a report.

## One measured run

Historical sample from before the TypeScript recount was removed. Current runs compare file and streaming adapters to native Lean. The old timing below is not a measurement of browser Wasm.

On 9 December 2026, the [default workload](benchmark-sample.json) ran on an Apple M5 Max with 128 GiB of memory, Darwin 27.2.0 arm64, 18 available logical CPUs, Node v26.12.1, SQLite 3.54.0 and Lean 4.36.0. The executable SHA-256 was `c4428efc87d441c230ccb2c1aa63aa33678b5146d7b5054f01ca8dcc55bcfcd4`.

| Per-return phase, six observations | Minimum ms | p50 ms | Maximum ms | Sum ms |
| --- | ---: | ---: | ---: | ---: |
| Read and unlock the voting key | 62.758 | 63.094 | 63.803 | 378.948 |
| Encrypt selections and construct proofs | 259.011 | 260.027 | 263.259 | 1,563.073 |
| Sign the packet | 0.805 | 0.821 | 0.948 | 5.137 |
| Accept and commit a signed receipt | 119.748 | 119.918 | 123.420 | 726.686 |

| Whole phase | Elapsed ms |
| --- | ---: |
| Create credentials, election, role keys and database | 1,223.981 |
| Open intake and check configuration and roll | 125.370 |
| Accept the six already signed packets in sequence | 726.694 |
| Verify all returned tickets against their trackers | 1.366 |
| Freeze, witness, decrypt, tally, audit and install the local result | 6,440.331 |
| Replay the final file with Lean | 585.462 |
| Replay the final file with TypeScript | 2,691.971 |

The contiguous intake batch processed **8.257 admissions per second** over its 726.694 ms interval. That interval contains the six acceptance calls in the first table. The signed packets totaled **106,194 bytes**. The complete public NDJSON record was **141,930 bytes**, including the configuration, roll, receipts, witness signatures, decryption shares and totals. Both verifiers found four effective votes, totals of `[0, 1, 2, 1]` and `[2, 1, 1]`, and a superseded first receipt. The last column in each contest is the blank count.

## Measurement boundaries

- The [voter code](../remote/protocol.ts) ran in Node on the same machine. Key unlock includes encrypted file reads and a signing challenge. Preparation covers encryption and proofs. Signing is timed separately. Phone hardware, UI interactions and transport were outside this exercise.
- [Local intake](../remote/intake.ts) ran at concurrency one, with a fresh signature and revision on every call. Each call includes the voter signature check, a Lean envelope verifier subprocess, receipt signing and the SQLite transaction with WAL and full synchronization. The batch excludes precomputation and subsequent receipt verification. The report uses nearest-rank percentiles. With six observations, p95 and p99 are both the maximum and tell us little about tail latency.
- The election clock was fixed one second before the deadline for every admission and advanced to the deadline for [finalization](../remote/operations.ts). Durations use the monotonic performance clock. All operators ran locally. Finalization includes repeated board validations, three witness signatures, two guardian shares and verification of the installed result. The two reported replays are additional full reads of the same file, Lean first, then [TypeScript](../remote/recount.ts) in the running Node process. Filesystem caches were left intact. The TypeScript verifier is independent of Lean and shares primitives with the voter client.
- This single short batch cannot establish sustained capacity or a deadline margin. It excludes network queues, hosted PostgreSQL, separate archive readback, concurrent writers and disaster recovery. The record size excludes private files, database pages, indexes, replicas and backups. Use [the hosted capacity exercise](hosting.md) for the next measurements under realistic arrival patterns and failures.
