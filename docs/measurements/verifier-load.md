# Native verifier load on signed public tallies

In this small desktop sample, rejecting a signed wrong total took about as
much CPU time as accepting the correct one. With four verifiers running,
the two median latencies were 551 ms and 555 ms. Budget for late refusals
when sizing a verification service.

## Reproduce the sample

From the repository root, use the pinned Node and Lean toolchains and
`/usr/bin/time` (macOS or GNU time on Linux). Build once and leave the
executable unchanged during the run.

```sh
make poll-cli
node tests/measure-verifier.ts 1 6
node tests/measure-verifier.ts 4 6
```

The [driver](../../tests/measure-verifier.ts) takes a concurrency limit
(1–8) and samples per case (1–100). Defaults are 2 and 6. Each worker
needs at least one request. After one untimed run of each case, workers
take alternating requests from a shared queue. Each starts a fresh
`safevote verify-tally test PIN CODE` process and supplies the SVT1 bytes
on stdin. The driver checks the exact success report or the expected
refusal and exit status. An unexpected result stops the measurement.
The JSON report contains aggregate metrics and public input digests.
The driver accepts no outside records and prints no ballots or replies.

Both [signed fixtures](../../tests/tally-fixture.ts) use the same election
with three registrations, one credential change, three submitted ballots,
two counted ballots and one contest. The [generator](../../tests/generate-views.ts)
signs a separate count row and checkpoint for the wrong total. Its shape
and bounds pass. [Lean](../../SafeVote/Format2/SumShares.lean) verifies the
guardian openings before the combination check refuses it.

| Case | Bytes | SVT1 SHA-256 |
| --- | ---: | --- |
| Valid | 249,333 | `10c047b7b47a85436fb3af9dceec35a815172cb0618f4bdab8b0acee8cc492c5` |
| Wrong total | 249,333 | `6b85a501eef49529f3755b7c8610d0259667e57e9aa136ba3e51c2ffe5421778` |

## Linux CI evidence

In the [CI workflow](../../.github/workflows/ci.yml), open **Lean / core**
and expand **Measure native verifier load on signed tallies**. After the
core tests, the Ubuntu job prints the checkout commit and runs
`node tests/measure-verifier.ts 2 3`. The job log holds the binary digest,
runner details and metrics for three valid and three wrong-total checks.
The two warm-ups are excluded. Incorrect outcomes or missing measurements
fail the step. Speed and memory use have no pass thresholds.

## Desktop run on 11 December 2026

Apple M5 Max, 18 logical CPUs, 128 GiB of memory, macOS 27.2.1 arm64,
Node 24.24.0 and Lean 4.36.0 pinned. The checkout was based on
`642565235557f256315fc7f2dae1d0a264159242111f4f17dcf4b0fcbb4f3116`.
The existing executable had SHA-256
`704e6e256825f43ec4b773200cc585ae9dd6655057c8cbc8a783d2af33dcf365`.
The host was shared with other development work.

| Workers | Outcome | Completed | Min ms | p50 ms | p95 and max ms | CPU seconds total | Largest verifier RSS, bytes |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | Accepted | 6 | 442.77 | 447.60 | 454.12 | 2.58 | 43,712,512 |
| 1 | Refused `tally.combine` | 6 | 445.68 | 450.45 | 460.45 | 2.60 | 43,696,128 |
| 4 | Accepted | 6 | 547.75 | 554.83 | 578.95 | 3.25 | 43,843,584 |
| 4 | Refused `tally.combine` | 6 | 540.14 | 550.99 | 582.83 | 3.23 | 43,810,816 |

The mixed batch completed 12 checks in 5.405 seconds with one worker
(2.22/s) and 12 in 1.683 seconds with four (7.13/s). Latency runs from
launching the timer through process exit and output collection, excluding
queue wait. Percentiles use nearest rank, so p95 is the maximum of six.
CPU sums user and system time reported for the verifiers. The timer rounds
each component to hundredths of a second on this host. RSS is the largest
single verifier’s high-water mark in each group. It excludes the Node
driver and cannot establish the simultaneous memory peak.

These short runs cover one small public tally. [Server sizing](../server-arithmetic.md#resource-and-release-checks)
still needs larger records, sustained arrivals, whole-service memory,
timeouts, disconnects and retries. This measurement says nothing about
the timing of operations on secret inputs.
