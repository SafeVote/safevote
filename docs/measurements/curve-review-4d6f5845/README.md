# Waiting for a verified ballot review

This native experiment measures the time from requesting review to receiving every verified selection. It uses the [reference ballot sizes](../../spec/06-ballot.md#69-bounds-on-the-voters-device) and runs the same P-384 Lean worker in both modes. The worker seals each contest, verifies its proofs with the joint arithmetic and checks the sealed selections against the supplied marks. It returns the digest, byte length and checked marks. The native host matches the marks to the request. The timing includes queued work and communication with the worker. The earlier browser timings and the 4 s and 10 s device targets refer to a different execution environment.

## Result on the native Mac

All four medians fell on [the measured revision](https://github.com/SafeVote/safevote/commit/e8b5d220db2e10edaef9360a6853d0f175e981e160b6f6371bb7f04d7a1eb75a). The voter spent about 6.8 seconds navigating the typical ballot and 24.9 seconds navigating the longest one before requesting review. The worker used that time to check every contest except the last. A late edit invalidated one more digest.

| Ballot | Last edit | Median at review | Median with background work | Current contests already verified |
| --- | --- | ---: | ---: | ---: |
| 28 contests | No | 3,443.11 ms | 97.44 ms | 27 of 28 |
| 28 contests | Yes | 3,469.47 ms | 234.19 ms | 26 of 28 |
| 100 contests | No | 14,102.14 ms | 133.17 ms | 99 of 100 |
| 100 contests | Yes | 14,016.06 ms | 301.32 ms | 98 of 100 |

All 32 trials returned the expected selections in order. Each of the 16 pairs gave identical final contest digests. The [raw trials](curve-review-trials.jsonl) include every pair, timestamp interval, part length, revision and digest. The file’s SHA-256 is `2a698526f7d9f108bd14ba5463c429aa70c577d6cfbe832ecce56f539f192cbb`.

Run `make curve-parts-test` for [OpenSSL examples and altered proofs](../../../tests/CurveSeal.lean), [edit and cancellation races](../../../tests/test_curve_review.ts), [worker integration](../../../tests/test_curve_native.ts) and the [practice terminal](../../../tests/test_curve_terminal.ts). The arithmetic checks compare the baseline and joint verifiers on six valid shapes and altered inputs. The timing comparison keeps the joint verifier fixed.

This closes [CURVE-02](../../open-work.md#curve-02) for the local practice journey. The result measures how much work the session can overlap with voter input. Faster navigation can leave a longer queue. The shipping voter uses the integer suite. [Physical phone measurements](../../open-work.md#curve-01), [secret arithmetic review](../../open-work.md#curve-03) and [P-384 group laws](../../open-work.md#curve-04) remain separate.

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
