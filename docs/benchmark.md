# Measure a Format 2 recount

Run `make benchmark` with the [developer prerequisites](development.md) and Chromium installed. Set `CHROMIUM` to the browser executable if needed. The default sample has four synthetic ballots. To try multiple sizes or WebKit, run

```sh
make benchmark TALLY_SIZES="4 16 64"
make browser-engines
SV_ENGINE=webkit make benchmark
```

The [generator](../tests/generate-views.ts) builds a fresh signed SVT1 record and checks the native Lean answer against the synthetic election. The [benchmark](../wasm/benchmark-tally.ts) opens a fresh worker offline for each size. It prints a result only after the entire browser report agrees byte for byte with native Lean. Supply up to eight sizes from 1 through 64.

Each JSON line reports the browser and version, ballot count, evidence length, hashes of the evidence and module, worker initialization time and verification time in milliseconds. The benchmark allows ten minutes per step and flags operations that exceed the usual 30-second limit. Record generation and browser automation are outside the timed intervals.

These are [recount measurements](shared-core.md#format-2-integer-recount). They do not measure sealing, signing, admission, closure or sustained service capacity. The [hosted capacity exercise](hosting.md) calls for concurrent submissions, recovery and independent readback under a realistic arrival pattern. The retired Format 1 benchmark used a different election, implementation and workload. Its measurements remain in Git history.

## Count recovery

Run `make poll-cli && node tests/benchmark_count_prefix.ts` to measure the cost of checking signed rows as they arrive. The [benchmark](../tests/benchmark_count_prefix.ts) uses two contests with ballots and signed predecessor fingerprints. It checks the resulting checkpoint against the witnessed fixture. Each scenario runs five times after warmup. The starting order rotates. The JSON includes raw samples and medians.

| Scenario | Native calls | Signed rows checked |
| --- | ---: | ---: |
| Propose once for both contests | 1 | 2 |
| Check each growing prefix, then propose | 3 | 5 |
| Also recheck the first row after a restart | 4 | 6 |
| Verify both rows in one session, then propose | 2 | 4 |
| Interrupt the session after row one, replay both in a fresh session, then propose | 3 | 5 |

The timer includes process startup and transport. The restart case includes the original first check and its replay. These measurements exclude signing, storage, witness calls and database recovery.

For N contests, checking each growing prefix visits N(N+1)/2 rows before the complete proposal. The session visits each row once as it arrives. At 100 contests the respective totals are 5,150 and 200 row checks, including the proposal. These totals exclude final witness confirmation. The larger counts in the JSON are arithmetic estimates. Only the two-contest cases are timed.

On the development Mac, the two-contest medians were 1.58 seconds with growing prefixes and 1.08 seconds using one session, including the proposal. With an interruption after the first row, those times were 2.06 and 1.58 seconds. The proposal alone took 0.55 seconds. These numbers measure verifier time on this fixture.

To time more contests, run `node tests/benchmark_count_scale.ts` after `make poll-cli`. The [scale benchmark](../tests/benchmark_count_scale.ts) creates signed elections with 1, 8 and 28 contests. Pass `--100` or `--256` for the larger runs, or `--smoke` for the one-contest CI check. Each contest has two options and no ballots. The test compares each returned statement with the original and checks the final checkpoint. It measures signed rows and session overhead. Add nonempty turnout and guardian opening work before using these results to size an election service.

On the development Mac the eight-contest stream plus proposal took 0.97 seconds. Checking growing prefixes and proposing took 3.54 seconds on the same election. At 28 contests the stream plus proposal took 2.36 seconds. At 100 contests it took 6.01 seconds, after 58.18 seconds to prepare the fixture, sign and generate the reference checkpoint. At the 256-contest limit, the fixture held 5,058,344 bytes of framed signed rows. Stream checking took 7.35 seconds and the complete proposal took 7.19 seconds, after 135.14 seconds of fixture preparation. Each size is timed once, separately from the two-contest medians.

Run `node tests/benchmark_count_ledger.ts` to isolate [SQLite ledger costs](../tests/benchmark_count_ledger.ts). It appends 1, 28, 100 and 256 synthetic pairs of 20 KiB each, checks the saved prefix, reopens the file and replaces the rows with a single batch. The reported file sizes include pages that SQLite retains for reuse. Logical compaction can increase the file size. This test uses dummy bytes and measures no election verification or external signing.
