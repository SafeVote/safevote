# Measure a Format 2 recount

Run `make benchmark` with the [developer prerequisites](development.md) and Chromium installed. Set `CHROMIUM` to the browser executable if needed. The default sample has four synthetic ballots. To try multiple sizes or WebKit, run

```sh
make benchmark TALLY_SIZES="4 16 64"
make browser-engines
SV_ENGINE=webkit make benchmark
```

The [generator](../tests/generate-views.ts) builds a fresh signed SVT1 record and checks the native Lean answer against the synthetic election. The [benchmark](../wasm/benchmark-tally.ts) opens a fresh worker offline for each size. It prints a result only after the entire browser report agrees byte for byte with native Lean. Supply up to eight sizes from 1 through 64.

Each JSON line reports the browser and version, ballot count, evidence length, hashes of the evidence and module, worker initialization time and verification time in milliseconds. The benchmark allows ten minutes per step and flags operations that exceed the usual 30-second limit. Record generation and browser automation are outside the timed intervals.

These are [recount measurements](shared-core.md#format-2-integer-recount). They do not measure sealing, signing, admission, closure or sustained service capacity. The [hosted capacity exercise](hosting.md) calls for concurrent submissions, recovery and independent readback under a realistic arrival pattern.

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

To time more contests, run `node tests/benchmark_count_scale.ts` after `make poll-cli`. The [scale benchmark](../tests/benchmark_count_scale.ts) creates signed elections with 1, 8 and 28 contests. Pass `--100` or `--256` for the larger runs, or `--smoke` for the one-contest CI check. Each contest has two options and no ballots. The test compares each returned statement with the original and checks the final checkpoint. It measures signed rows and session overhead. The populated benchmark below also exercises guardian openings.

On the development Mac the eight-contest stream plus proposal took 0.97 seconds. Checking growing prefixes and proposing took 3.54 seconds on the same election. At 28 contests the stream plus proposal took 2.36 seconds. At 100 contests it took 6.01 seconds, after 58.18 seconds to prepare the fixture, sign and generate the reference checkpoint. At the 256-contest limit, the fixture held 5,058,344 bytes of framed signed rows. Stream checking took 7.35 seconds and the complete proposal took 7.19 seconds, after 135.14 seconds of fixture preparation. Each size is timed once, separately from the two-contest medians.

Run `node tests/benchmark_count_ledger.ts` to isolate [SQLite ledger costs](../tests/benchmark_count_ledger.ts). It appends 1, 28, 100 and 256 synthetic pairs of 20 KiB each, checks the saved prefix, reopens the file and replaces the rows with a single batch. The reported file sizes include pages that SQLite retains for reuse. Logical compaction can increase the file size. This test uses dummy bytes and measures no election verification or external signing.

### Count verification with turnout

Run `make poll-cli && node tests/benchmark_count_populated.ts` for one contest and eight contests, or pass `1` or `8` to choose a single size. Each election has one counted ballot that marks an option in every contest. The fixture checks the option totals in order, alternating between `[1, 0]` and `[0, 1]`, and verifies both guardians’ opening proofs for each contest. The count authority signs each row containing those proofs. [Signed fixture](../tests/populated-count-fixture.ts)

The benchmark times one fresh native stream and one complete native proposal. It checks each streamed statement byte for byte against the one derived from the guardian responses and compares the proposal with the fixture’s checkpoint. Each timer includes process startup, transport and comparison. Fixture generation, signing and the initial guardian checks have a separate timer. [Benchmark runner](../tests/benchmark_count_populated.ts)

One run on a shared Apple M5 Max workstation with Node 24.24.0 produced the following wall-clock times, rounded to milliseconds.

| Contests | Counted ballots | Framed count row bytes | Fixture (ms) | Stream (ms) | Full proposal (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1 | 22,121 | 4,289 | 339 | 335 |
| 8 | 1 | 176,968 | 8,526 | 908 | 894 |

Increasing the number of contests keeps turnout fixed at one. The table has one sample per size and covers local verification through the proposal. A service capacity measurement would also need higher turnout, concurrent work, durable writes and witness latency.

Use `node tests/benchmark_count_populated.ts --grouped` to exercise replacement and multiple counting groups. Each election has three signed submissions. Lean verifies that the earlier West ballot was voided, the East ballot and replacement West ballot counted, and each published group total matches the expected votes. Setup includes generation of negative test vectors and a complete verification of the final record. [Grouped fixture](../tests/grouped-count-fixture.ts)

| Contest and group totals | Framed count row bytes | Fixture (ms) | Stream (ms) | Full proposal (ms) |
| --- | ---: | ---: | ---: | ---: |
| City, ward `[1, 1]` | 22,174 | 15,038 | 406 | 404 |
| City, ward `[0, 1]` and annex `[1, 0]`. Library, ward `[1, 0]` | 46,720 | 9,257 | 544 | 543 |

These single runs used the same workstation and Node version as above. Both the number of contests and group membership change between runs. To measure the cost of grouping alone, hold the contests and ballots fixed and vary the partition.

### Independent count signer

Run `make poll-cli && node tests/benchmark_count_signer.ts` for one and eight contests. Pass `1`, `8`, `28`, `100` or `256` to time one size. The two largest runs can take several minutes each. Each sample starts with a fresh test election, a retained SQLite recorder and a separately provisioned count key. All contests have two options and zero ballots. The guardian adapter supplies the empty groups for each contest in definition order. [Benchmark runner](../tests/benchmark_count_signer.ts)

Setup ends after the recorder freezes the election, binds the close ledger and provisions an empty signer store and checkpoint. The tally timer starts when the supervisor launches the local signer process. It includes both closing signatures, guardian processing, durable writes, count signing and final witness confirmation. The two columns of round-trip times are **included in the tally time**. They sum the time the recorder spends waiting for each type of request over the child process pipes.

The signer first checks the empty prefix and independently verifies the close, key enrollment and expected statements. It then acknowledges each saved row and finally the complete batch. This gives N signing requests and N + 2 observations for N contests. The signer now opens one Lean session, replays any saved rows at startup and checks each new signature once. After timing, the benchmark reopens the signer store, matches its N saved rows byte for byte against the recorder’s batch and checks the final acknowledgement. Native Lean verifies the signed SVT1 record, contest order and empty results.

The baseline at `4964bd7` ran the full native prefix check for every signature. The second run used [one session in the signer](../remote/format2/key-verifier.ts). Times are milliseconds, one sample per size and implementation on a shared Apple M5 Max workstation with Node 24.24.0.

| Contests | Signer verification | Setup | Tally | Signing round trips | Observation round trips |
| ---: | --- | ---: | ---: | ---: | ---: |
| 1 | Full replay | 4,856 | 8,975 | 979 | 2,391 |
| 1 | One session | 3,965 | 7,203 | 507 | 2,204 |
| 8 | Full replay | 4,313 | 17,641 | 8,534 | 2,507 |
| 8 | One session | 3,585 | 11,687 | 4,090 | 2,374 |
| 28 | Full replay | 3,594 | 43,183 | 33,231 | 2,126 |
| 28 | One session | 3,565 | 27,882 | 15,683 | 2,537 |

At 28 contests the tally took 15.3 seconds less. In those runs the recorder sent the growing prefix to the signer, which compared the exact bytes with its retained rows. These local runs cover zero turnout and one uninterrupted writer. A capacity estimate needs repeated measurements with populated elections, concurrent writers and network latency.

#### What does the growing prefix cost?

At `f8b8f92`, the recorder sent the earlier rows on each signing request and the rows recorded so far on each observation. Compaction sent the complete batch once more. For N contests that took N(N + 1) row copies. At 256 contests the 5.06 MB batch accounted for 1.30 GB of repeated prefix traffic.

The benchmark reports this full-prefix reference as `fullPrefixBytes`, including the four-byte length before each signed pair. It excludes count requests, statements, other pipe headers and replies. A separate counter, `replayUpstreamBytes`, measures all command bytes written to the replay child’s stdin under the installed pipe encoding. It excludes replies and setup sent over the separate control channel. This counter was added after the two baseline timings below.

The full-prefix baseline used the same workstation and Node version as above. Each size ran once at reduced priority while other jobs were active. Times are wall-clock milliseconds, rounded to the nearest millisecond. Compare byte counts directly. Timing differences also reflect changes in machine load.

| Contests | Final batch (bytes) | Full prefixes (bytes) | Tally | Signing round trips | Observation round trips | Ledger appends |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 1,975,784 | 199,592,748 | 156,772 | 115,446 | 7,988 | 691 |
| 256 | 5,058,344 | 1,300,222,044 | 284,370 | 210,057 | 16,060 | 3,078 |

Signing and observation round trips include the signer’s own SQLite transactions and checkpoint updates. Ledger appends measure the recorder’s separate SQLite transactions, including their consistency checks. All three timings are part of the tally.

Two more passes **after** the tally measure different work on the same signed rows.

| Contests | Pipe and comparison | Stream verification |
| ---: | ---: | ---: |
| 100 | 1,701 | 5,832 |
| 256 | 5,957 | 12,909 |

- The [pipe replay](../tests/benchmark_count_pipe.ts) uses the installed signer protocol to send the same sequence of commands to another local child using a synthetic connection identity. The child compares each prefix with the completed rows in memory and returns the saved signatures. The timer includes framing and hashing. It excludes startup, signing, storage and verification.
- The [verifier replay](../remote/format2/key-verifier.ts) checks the same sequence of prefixes and new rows in a fresh Lean session. Its timer includes process startup and shutdown. Reconstructing the closed election happens before timing starts.

These passes repeat work in isolation. Subtracting them from the live tally would give an unreliable estimate of signing time.

#### Reusing acknowledged rows

The [signer pipe](../remote/format2/count-signer-pipe.ts) can refer to the last list of rows the signer acknowledged. For an uninterrupted replay starting empty, the [wire check](../tests/benchmark_count_pipe.ts) counts 62 bytes plus the initial request, 93 bytes plus each signing statement, 94 bytes plus each new signed pair and a final 90 bytes for compaction. Each figure includes the outer length field. A changed prefix or new connection requires a full message. The signer checks the complete reconstructed input on every call.

These runs used the encoding in `a743da5` on the same shared Mac. The earlier encoding column is calculated for the same message lengths. It adds the repeated count requests, statements and framing to the full-prefix bytes above. The current column is the replay child’s measured incoming traffic. Both exclude replies and setup. Times are single samples in milliseconds with other work running.

| Contests | Earlier encoding (bytes, calculated) | Current encoding (bytes, measured) | Pipe and comparison | Stream verification | Recorder appends | Live tally |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 200,116,808 | 1,998,950 | 151 | 3,709 | 631 | 124,532 |
| 256 | 1,303,399,976 | 5,117,234 | 232 | 7,939 | 2,289 | 206,931 |

The change reduces bytes sent between processes. The signer still reads saved rows and verifies new signatures. The [reconnect test](../tests/test_count_signer_pipe.ts) checks the full first observation after a lost reply and the return to short messages. `make retention-test` runs the one-contest benchmark with an exact byte check and no timing threshold.

#### Reconnecting and handing over a count

Run this [benchmark](../deploy/postgres/benchmark-count-handover.ts) with
PostgreSQL's server tools on the path or set `PG_BINDIR`. The launcher creates
and removes a local cluster. All ballots, roles and keys are synthetic.

```sh
make poll-cli
sh deploy/test-postgres.sh deploy/postgres/benchmark-count-handover.ts
```

Each run keeps the city and library contests fixed. East votes Yes on the
city question only. West replaces its credential and votes No on the city
question and Yes on the library question. The verifier checks every ballot's
disposition, including the voided first West ballot, the participating cells
and the exact option totals. East alone produces one group. West alone and
both together produce two, with both units combined for the city result.

The original writer stops after the signer acknowledges the city row. The
same writer reconnects to a fresh signer process and repeats that observation.
A [frozen transfer](../remote/format2/frozen-transfer.ts) then moves the
PostgreSQL journal to a successor and advances the signer generation. The
successor opens a third connection, checks the first row and signs only the
library row. The benchmark reopens the signer against its independent checkpoint,
compares both rows byte for byte with the recorder and checks that the
signer acknowledged compaction.

One run per case on 11 December 2026 on a shared Apple M5 Max with Node
24.24.0 and PostgreSQL 17.12, using `574c2e98` plus the benchmark. Times are wall-clock milliseconds.
Other work ran concurrently. West also adds a reissue, so elapsed time
cannot isolate group count. Setup includes generation, admission and freezing. The source and successor times include signer startup and
shutdown. The two SQLite ledger appends are included in those times. The
last column is a separate native check of the completed signed record.

| Counted voters | Setup | Source | Reconnect | Transfer | Successor | Both appends | Final verification |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| East | 8,968.81 | 9,804.72 | 3,583.88 | 22,492.39 | 16,510.93 | 4.97 | 980.17 |
| West | 10,342.88 | 12,524.50 | 5,377.73 | 36,346.99 | 20,416.73 | 6.02 | 914.10 |
| Both | 13,678.96 | 11,477.02 | 4,595.86 | 35,614.97 | 15,614.34 | 4.46 | 672.95 |

The benchmark measures command and reply bytes directly on the local pipes.
It replays the same rows on one uninterrupted pipe for comparison. Each new
connection adds exactly one full observation of the count request and city
row, including framing. The reconnect and successor each incur that cost.
All columns below are bytes. Replies cover all three real connections.

| Counted voters | Uninterrupted commands | Source | Reconnect | Successor | All commands | All replies |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| East | 47,515 | 27,471 | 24,910 | 44,954 | 97,335 | 42,160 |
| West | 54,608 | 29,834 | 27,274 | 52,048 | 109,156 | 44,524 |
| Both | 54,647 | 29,873 | 27,300 | 52,074 | 109,247 | 44,537 |

After the tally, a separate pass copies the signed pairs from all eight
command prefixes and compares each copy with the corresponding saved winner.
The copy and comparison timers each cover 1,000 passes. The pipe replay and
the independent Lean stream check each run once. The latter checks both
signed rows against the statements derived from the close. These are
isolated measurements. They do not estimate time saved in the live count.

| Counted voters | Pair bytes per pass | Copy, ms | Compare, ms | Uninterrupted pipe, ms | Lean stream, ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| East | 172,176 | 30.33 | 10.82 | 13.33 | 523.64 |
| West | 176,900 | 30.63 | 10.01 | 5.71 | 949.59 |
| Both | 176,978 | 24.71 | 9.32 | 4.24 | 600.34 |

The byte comparison covers local signer traffic. It excludes database
traffic and key provisioning. These short runs do not measure remote
network latency or predict the cost of transferring a long prefix.

## Mapping named choices

Run `make signed-ballot-test drivers=BenchmarkChoiceNames` for the native
[Lean benchmark](../tests/BenchmarkChoiceNames.lean). Each call constructs
the marks and checks the full result. Input generation, decoding, duplicate
and unknown-name validation, signing and encryption are outside the timer.
The two orders take the first options in ascending order or the last in
descending order. At full approval they give the same marks.

On 11 December 2026 an Apple silicon Mac gave these median times per call
in **microseconds**, first order / last order. Each median uses five
samples after warmup. These are synthetic mapping workloads. Large rows
stress the loop in isolation and need not fit a complete ballot.

| Options × selections | Identifier bytes | String comparison at `8c67dcb` | Fixed-width loop at `9673cdd` | Unrolled comparison |
| --- | ---: | ---: | ---: | ---: |
| 12 × 3 | 12 | 0.25 / 0.25 | 3.33 / 3.34 | 1.90 / 1.88 |
| 64 × 8 | 12 | 2.18 / 2.12 | 30.85 / 30.91 | 9.65 / 9.66 |
| 1,024 × 1 | 64 | 14.72 / 14.66 | 105.74 / 103.32 | 68.94 / 68.82 |
| 1,024 × 512 | 64 | 1,853 / 1,856 | 23,330 / 23,367 | 1,043 / 1,043 |
| 1,024 × 1,024 | 64 | 3,962 / 3,750 | 52,814 / 48,451 | 2,357 / 2,363 |

Preparing padded keys still costs time on sparse inputs. On dense inputs,
unrolling lets the compiler combine fixed-offset loads. Lean checks that
the unrolled code computes the same result as the 65-step loop. The
[compiled Wasm inspection](measurements/named-choices.md) records the
instructions separately. These native measurements cannot establish
browser performance or constant-time execution.

### Replay the mapping benchmark in Wasm

Run `python3 -IB wasm/build.py --benchmark-choices --fetch` to compile the
same Lean driver into a temporary reactor. With the pinned inputs already
available, omit `--fetch`. Node supplies a WASI monotonic clock. The driver
checks each mark vector, then prints CSV. The builder discards the reactor.
The [browser workflow](../.github/workflows/wasm.yml) checks that the
installed modules and notices keep their original digests.

On the same host, Node 24.24.0 (V8 13.6) ran the loop and the unrolled
version in four fresh processes in the order loop, unrolled, unrolled,
loop. These ranges cover four medians per implementation across both
selection orders. Apply the same benchmark driver to both revisions when
repeating the comparison.

| Options × selections | Fixed-width loop | Unrolled comparison |
| --- | ---: | ---: |
| 12 × 3 | 5.69–8.74 µs | 3.62–4.07 µs |
| 64 × 8 | 53.39–65.80 µs | 23.43–24.26 µs |
| 1,024 × 1 | 210–270 µs | 144–157 µs |
| 1,024 × 512 | 39.92–48.55 ms | 10.06–10.63 ms |
| 1,024 × 1,024 | 79.98–95.87 ms | 21.68–22.80 ms |

The workload isolates mapping in local V8. Use the [private device
page](../wasm/README.md#time-a-private-test-ballot-on-a-phone) to measure
a complete ballot on a phone.

### Selection count and name length

With eight names selected, longer identifiers increased decoding time
in both builds. The time to map those names onto the ballot changed
little. With name length fixed, selecting more names increased mapping
time, especially in Wasm. The current mapper compares each option with
every selection.

Run the same [Lean driver](../tests/BenchmarkChoiceNames.lean) on both
targets. Each run emits 360 data rows. Divide `elapsed_ns` by `calls`
for the mean time per call in each batch.

```sh
SV_CHOICE_FACTORS=1 make signed-ballot-test drivers=BenchmarkChoiceNames
SV_CHOICE_FACTORS=1 python3 -IB wasm/build.py --benchmark-choices --fetch
```

The driver holds the 64 canonical options and selection order fixed.
It crosses 0, 1, 8 and 64 selections with 2, 12 and 64 bytes per name.
Every batch checks its output. Five rounds per process rotate the first
case after warmup. The table shows the median of 15 batch means from
three fresh processes, in **microseconds per call**. These runs used an
Apple M5 Max, macOS 27.2.1, Lean 4.36.0 and Node 24.24.0 on 11 December
2026. Other processes shared the host.

| Target | Bytes per name | Selected | Decode | Reject malformed | Prepare keys | Copy 65 bytes per key | Map choices | Hash option list |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Native | 2 | 8 | 2.11 | 1.79 | 2.69 | 2.06 | 3.47 | 266.50 |
| Native | 64 | 8 | 5.51 | 5.20 | 2.69 | 2.05 | 3.54 | 455.24 |
| Native | 12 | 1 | 1.27 | 1.07 | 2.58 | 1.86 | 2.63 | 297.10 |
| Native | 12 | 64 | 12.31 | 11.29 | 5.05 | 3.62 | 13.32 | 296.76 |
| Wasm | 2 | 8 | 4.17 | 3.30 | 6.59 | 5.57 | 17.65 | 770.61 |
| Wasm | 64 | 8 | 10.11 | 8.54 | 6.68 | 5.53 | 17.88 | 1,380.89 |
| Wasm | 12 | 1 | 2.65 | 2.03 | 5.97 | 5.02 | 6.49 | 898.96 |
| Wasm | 12 | 64 | 24.64 | 20.79 | 11.66 | 9.80 | 106.61 | 870.06 |

Each column measures a separate operation. Mapping includes key preparation.
The malformed packet changes the final byte. The copy control allocates,
copies and compares already padded keys. It does not count allocations.
The SHA-256 control uses a prebuilt public option list that stays identical
as the selection count changes. The actual draft hashes a full presentation.
The reported clock unit is nanoseconds. Its accuracy depends on the host.
These desktop trials leave device timing, cancellation and memory traffic
open for measurement.

### Count allocation requests in Wasm

Run the same batches with a counter in place of the clock. This option
links a disposable reactor with `--wrap=malloc`. A test allocation must
increment the counter exactly once before any measurement is accepted.

```sh
SV_CHOICE_ALLOCATIONS=1 python3 -IB wasm/build.py --benchmark-choices --fetch
```

Subtract `loop_malloc_calls` from `malloc_calls` and divide by `calls`.
The matched loop selects each input and checks that it exists. It made
two requests per batch. Three runs gave identical counts on all 360
rows with the toolchain above. The table shows requests per checked call
at all three identifier widths.

| Selected | Decode | Reject malformed | Prepare keys | Copy keys | Map choices |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 73 | 32 | 192 | 128 | 192 |
| 1 | 83 | 66 | 195 | 130 | 195 |
| 8 | 143 | 120 | 216 | 144 | 216 |
| 64 | 597 | 518 | 384 | 256 | 384 |

Longer names cost more time to decode with the same number of requests.
The public option-list hash made 36,827, 41,044 and 62,991 requests
for 2-, 12- and 64-byte names respectively, independent of selection
count. The counter sees calls routed through the wrapped symbol. It
does not measure allocation sizes, live memory or native behavior.

### Where the option-list hash allocates

Run the [stage probe](../tests/BenchmarkChoiceNames.lean) on the same
three public arrays. This uses the ordinary disposable allocation build.

```sh
SV_CHOICE_ALLOCATIONS=1 SV_CHOICE_SHA=1 python3 -IB wasm/build.py --benchmark-choices --fetch
```

The probe calls the [imported SHA-256 stages](../third_party/lean4-hash/Hash/Sha256/Fast.lean)
and checks all three digests against Python `hashlib.sha256` answers. Each
measurement includes checking its output. Differences between nested calls
on the first block gave the following breakdown on the pinned wasm32 build.
The probe checks the sum against processing every block and the full digest.

| Stage per padded 64-byte block | Calls to `malloc` |
| --- | ---: |
| Read 16 words | 34 |
| Initialize the 64-word schedule | 130 |
| Expand the schedule | 48 |
| Run 64 rounds | 192 |
| Add the final eight words to the incoming state | 18 |
| **Total** | **422** |

On wasm32, Lean boxes a `UInt32` stored in an array. The generated round
allocates one array and boxes two new words, reusing the other six.
Padding cost 24 requests per message. Output conversion cost 89, 86 and
89 requests respectively. In `Fast.bytesOfWord`, the unshifted word passes
through `Nat`. Values from 2³¹ upward exceed the immediate range on wasm32.
Eight zero words took 74 requests and eight words equal to 2³¹ took 98.
The three digests had 5, 4 and 5 high words, matching three extra requests
per high word. For example, the 5,549-byte array cost 24 + 87 × 422 + 89
= 36,827 requests. This variation occurs on public data here.

The [vector helper](../third_party/lean4-hash/Hash/Sha256/Vec.lean)
builds a list before making the array. The probe proves that Lean's
`Vector.ofFn` gives the same vector for every length and element function.
Constructing matching 16-, 64- and 8-word vectors took 185 requests through
the helper and 97 directly. A local `@[csimp]` rewrite affected newly compiled
calls only. The generated hash module still called the original helper.

### Direct vectors in the compiled SHA-256 module

On 11 December 2026 [upstream](https://github.com/pure-algebra/lean4-hash/blob/ab7eda433f0390fde7aa240189761540c9744c79/Hash/Sha256/Vec.lean)
still used the pinned list constructor. We tested a proposed change in a
disposable copy at SafeVote `2b8ff045`. It substitutes `Vector.ofFn` in
the three executable definitions in `Fast.lean` and changes the corresponding
lookup step in each proof. The generated `Fast.c` then called `Array.ofFn`
at all three sites. The specification and reference implementation still
used the original helper.

Both compiled Wasm builds on macOS arm64 (Lean 4.36.0, Node 24.24.0,
WASI SDK 33) matched all three independent Python `hashlib.sha256` answers
in the [stage probe](../tests/BenchmarkChoiceNames.lean). Direct construction
cut wrapped `malloc` calls from **422 to 334 per padded block** (20.9%).
Reading the words, initializing the schedule and adding the final state
fell from 34, 130 and 18 calls to 18, 66 and 10. Expansion, rounds, padding
and output conversion were unchanged.

| Identifier bytes | Array bytes | Blocks | Pinned calls per digest | Direct calls per digest |
| ---: | ---: | ---: | ---: | ---: |
| 2 | 5,549 | 87 | 36,827 | 29,171 |
| 12 | 6,189 | 97 | 41,044 | 32,508 |
| 64 | 9,517 | 149 | 62,991 | 49,879 |

**Retain the pin.** The direct lookup proof adds `Classical.choice` to
`Hash.Sha256.sha256_spec`, which currently uses only `propext` and
`Quot.sound`. SafeVote permits that axiom, but the [upstream SHA-256
proof boundary](../third_party/lean4-hash/Hash/Sha256/Vec.lean) excludes it.
The allocation counts establish neither a speedup nor a memory bound.

Run the stage probe above for the pin. For the candidate, run this from
the repository root with the same toolchain. The second substitution
changes only the first lookup on each proof line, preserving the other
side of the equality.

```sh
scratch=$(mktemp -d)
git archive 2b8ff045 | tar -xf - -C "$scratch"
(
  set -eu
  cd "$scratch"
  cp -R third_party/lean4-hash candidate
  sed 's|third_party/lean4-hash|candidate|' lakefile.toml > candidate.toml
  mv candidate.toml lakefile.toml
  file=Hash/Sha256/Fast.lean
  sed -e 's/^  Vec\.ofFn /  Vector.ofFn /' \
      -e 's/Vec\.getElem_ofFn/Vector.getElem_ofFn/' \
      "third_party/lean4-hash/$file" > "candidate/$file"
  SV_CHOICE_ALLOCATIONS=1 SV_CHOICE_SHA=1 python3 -IB wasm/build.py --benchmark-choices --fetch
  printf 'import Hash.Sha256.Api\n#print axioms Hash.Sha256.sha256_spec\n' > Check.lean
  lake env lean Check.lean
)
```

### Reusing a zero-filled name key

[ChoiceName.prepare](../SafeVote/Format2/ChoiceName.lean) now sets the length
in a private copy of a 65-byte zero template and copies in the name. Lean
proves the resulting bytes equal the previous concatenation at `429aab6`.
This saves work on sparse selections. The copy still depends on name length.

On 11 December 2026 the same driver ran on a shared M5 Max Mac with Lean
4.36.0 and Node 24.24.0. Each block used four fresh processes, old, new,
new, old or the reverse. For each version we took the median of the four
reported medians across both orders and both processes. The table gives
the change in time per call across four native blocks and one Wasm block.

| Options × selections | Native | Wasm in V8 |
| --- | ---: | ---: |
| 12 × 3 | −71% to −66% | −57% |
| 64 × 8 | −69% to −59% | −41% |
| 1,024 × 1 | −51% to −39% | −45% |
| 1,024 × 512 | −17% to +10% | −0.6% |
| 1,024 × 1,024 | +1% to +49% | −2% |

Full selection took longer in every native block. In the two closest
repeats it rose from 2.37 to 2.55 ms. These measurements cover mapping
alone. Shared machine load varied, particularly on the dense rows.

### How much does the identifier alphabet matter?

Run `make signed-ballot-test drivers=BenchmarkToken` to time the full Lean
`isToken` check on 64-byte strings. The [driver](../tests/BenchmarkToken.lean)
alternates each string with its reversal, rotates the order of the four
classes, checks every result and excludes construction and printing.
After 2,000 warmup calls per class, each process runs eight rounds of
20,000 calls per class. Divide each elapsed time by that row’s call count.

On a shared Apple M5 Max running macOS arm64, eight fresh processes per
version ran in balanced order. The medians of the 64 batch means, in
nanoseconds per call, were as follows.

| Accepted input | Short-circuit check at `4336728` | Combined byte tests |
| --- | ---: | ---: |
| Digits | 402 | 439 |
| Uppercase | 410 | 434 |
| Lowercase | 407 | 433 |
| Punctuation | 431 | 433 |

The old check returned as soon as it recognized a class. The new one
evaluates all six byte predicates. Digits took longer in this run and
the spread between classes narrowed. The [Lean proof](../SafeVote/Cbor/Codec.lean)
covers all 256 byte values. The timing sample covers valid equal-length
inputs on one machine. Invalid input can still stop at the first bad byte.
