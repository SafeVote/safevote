# Waiting for a verified ballot review

This native experiment measures the time from requesting review to receiving every verified selection. It uses the [reference ballot sizes](../../spec/06-ballot.md#69-bounds-on-the-voters-device) and runs the same P-384 Lean worker in both modes. The worker seals each contest, verifies its proofs with the joint arithmetic and checks the sealed selections against the supplied marks. It returns the digest, byte length and checked marks. The native host matches the marks to the request. The timing includes queued work and communication with the worker. The earlier browser timings and the 4 s and 10 s device targets refer to a different execution environment.

## Frozen inputs and timing protocol

We fixed this protocol against repository base `4d6f5845095619980284f57b94254373e65bd7a27fe6b367336eef4eb0e9d2bf`. The measurement host is an Apple M5 Max running macOS 27.2.1 (26B131) on arm64, Node 24.24.0 and native Lean 4.36.0. The first output line identifies the precise implementation revision, executable and TypeScript sources. Both schedules use the same combined proof check. This is a shared development host with the repository test suite running in parallel. Alternating the order limits the effect of load changes. Treat the results as a local comparison of schedules.

The ballot sizes come from §6.9. The specification leaves the order of contest widths open, so this run fixes the following [layouts](../../../ui/curve-review/ballots.ts). Every contest has a limit of one and binary marks. Contest indices start at zero. Contest `i` selects column `i % width`; a late edit switches contest zero from column zero to column one.

| Condition | Contest widths, in order | Timing starts |
| --- | --- | --- |
| `typical-clean` | 19 contests of width 3, then 9 of width 2 (75 columns) | Immediately after leaving contest 28 |
| `typical-edit` | Same 28 contests | Immediately after editing contest one following the last departure |
| `longest-clean` | 10 contests of width 4, then 90 of width 3 (310 columns) | Immediately after leaving contest 100 |
| `longest-edit` | Same 100 contests | Immediately after editing contest one following the last departure |

A fresh voting session marks and leaves each contest in order. It waits 250 ms of monotonic-clock time between departures, with no wait for sealing to finish. The voter requests review immediately after the final action. In mode A, `on-review`, the worker receives its first request at review. In mode B, `on-leave`, each departure makes the current revision eligible for background sealing. A late edit requires a fresh first-contest digest. Both modes use the same publicly reproducible root seed and the same per-contest, per-revision derivation. The seed is synthetic test data.

The official run executes the four conditions in table order using **one long-lived worker process** and one fresh session per trial. Each condition has four pairs in order AB, BA, AB, BA. All 32 trials count, including the first. One mode’s median is the arithmetic mean of its middle two times among the four trials, measured in milliseconds with a monotonic clock. For each condition the background median must be strictly lower than the at-review median. The process must fail if any trial’s verdict, selected marks, revisions, order or paired digests differ from their expectations. A measurement run that fails any of the four timing comparisons does not pass CURVE-02.

The JSON Lines output records each trial’s elapsed time, completions at the instant review was requested, the final revision and digest for every contest, and each pair’s agreement. Digest equality compares hashes of the canonical sealed contest bytes. It relies on the underlying digest’s collision resistance. Device CPU, OS, Node version, binary digest and source hashes identify the run.

## Run

Build the native curve-review worker from the checkout being evaluated and run the [benchmark](../../../tests/benchmark_curve_review.ts).

```sh
lake build test-curve-review
node tests/benchmark_curve_review.ts --worker .lake/build/bin/test-curve-review > curve-review-trials.jsonl
```

For a development run, append `--condition typical-clean`, `typical-edit`, `longest-clean`, or `longest-edit`. Each runs four pairs for the selected condition. The official run uses all four conditions in one process.
