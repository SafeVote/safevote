# Load and recovery on the supervised voter service

With both SQLite and PostgreSQL, the voter service recovered after eight
stalled uploads disconnected. An exact retry returned the original signed
history without a new signature. The mixed workload repeats requests
against one accepted ballot. The [growing-history workload](#distinct-ballots-and-a-growing-history)
adds a new voter’s ballot at each step.

## Reproduce the run

Use the repository’s Node and Lean versions, with `/bin/ps` and
`/usr/bin/time -p` on macOS or Linux. From the repository root, build
once and leave the executable and Wasm modules unchanged during the run.

```sh
make poll-cli wasm
node tests/measure-poll.ts 4 64
```

For PostgreSQL, run the same workload as an ordinary user with PostgreSQL
17 server tools. Set `PG_BINDIR` to their directory if `pg_config` cannot
locate them. These commands reuse the CLI and Wasm modules above.

```sh
make hosted-install
sh deploy/test-postgres.sh deploy/postgres/measure-poll.ts 4 64
```

The [wrapper](../../deploy/test-postgres.sh) starts a temporary cluster on
a private Unix socket and removes it on exit. The [launcher](../../deploy/postgres/measure-poll.ts)
provisions a new database with a separate owner. The poll uses the
[restricted writer](../../deploy/postgres/poll-store.ts). After shutdown,
a fresh read-only session checks for a guarded election, one witnessed
slot per accepted ballot and one history for each step including the
opening. The custody journals remain in SQLite.

By default the [driver](../../tests/measure-poll.ts) takes a client count (1–8)
and the number of requests of each kind (1–100). Defaults are 4 and 8.
Each client needs at least one request. The driver accepts no external
address or voter data. It prints aggregate JSON and removes its private
temporary databases on shutdown.

For the mixed workload the [service process](../../tests/measure-poll-service.ts) creates a fresh
three-registration test election. Two separate voter devices sign ballots
prepared by Lean/Wasm. The driver uses the normal loopback
[voter listener](../../remote/format2/voter-server.ts) and the
[supervised recorder](../../scripts/dev/poll-recording.ts) with its
retained history, reservation journal, admission signer and native Lean checks.

1. Check both candidates against the opening, then submit them concurrently.
   Require one accepted append and one pending or stale-head conflict. Check
   the signed reply against the saved packet using the holder’s Wasm verifier.
2. Keep the clients busy with alternating exact retries, altered submissions
   and head reads. By default each client starts its next request after a reply.
   The altered candidate changes one bit in the other ballot’s contest part.
   Native Lean must return `ballot.part` against the new history. The service
   must return 422 for that submission when admitted for checking. Successful replies
   must match the original bytes.
3. Reserve a 16 MiB decoded submission and try a second, chunked cast. The
   listener charges the chunked upload at its maximum. Together they exceed
   the 32 MiB budget. Require HTTP 503 with `Retry-After: 1` while a head read
   succeeds. Complete the first upload with synthetic zero bytes and require 422.
4. Hold eight small uploads open. Require the same 503 refusal for a cast
   and a head read. Disconnect all eight, retry the exact accepted packet,
   and read the current history. Allow up to three one-second waits for busy
   replies. Check that the entire run used one intake and one witness signature
   for admission.

## Distinct ballots and a growing history

To measure a new admission at every step, run either command after the
setup above. Choose 2–64 voters. This mode uses its own
test roll and runs separately from the mixed workload.

```sh
node tests/measure-poll.ts --new 4
sh deploy/test-postgres.sh deploy/postgres/measure-poll.ts --new 4
```

The [generator](../../tests/measure-poll-roll.ts) prepares one signed
ballot per voter before timing starts. Each cast waits for the previous
head. The client decodes replies with the voter app’s transport and reads
the new head after each cast. The timer includes those reads. It ends
before Wasm checks every receipt and native Lean checks the final tracker
sequence. After shutdown the driver counts all slots, witnessed ballots
and history rows in the database.

On 11 December 2026 the four-voter smoke test on a shared Apple silicon
host with Node 24.24.0 gave the following results.

| Store | Casts and head reads | Verified receipts | Retry and head read after disconnect |
| --- | ---: | ---: | ---: |
| SQLite | 10.451 s | 4 of 4 | 1.969 s |
| PostgreSQL 17.12 | 12.142 s | 4 of 4 | 2.426 s |

Both histories grew from 146,491 to 179,552 bytes. Each poll returned
the first receipt byte for byte twice, refused one stale head and two
invalid casts, and returned three busy replies under the overload probes.
No retry used a fresh signature. CPU time covers the service tree’s
entire lifetime, including fixture generation. RSS sampling begins after
generation. These small sequential runs exercise correctness as the history
grows. Other work was running on the host, so use controlled repeated runs
to compare stores or estimate capacity.

### What the admission signers retain

Every `--new` run [checks the signer files](../../tests/measure-poll-storage.ts)
after the timed requests and retry probes. Both backends use one local
SQLite file per verified position. The `admissionSignerStorage` report gives
the number of completed files, their total length in bytes and the sum of
their [SQLite file change counters](https://www.sqlite.org/fileformat.html#file_change_counter).
Each fresh rollback journal database records seven changes. Creating the
schema, setting the initial state and starting the request account for three.
Each of the two signatures adds a grant and a saved reply.

On 11 December 2026, both backends reported 12,288 bytes and seven changes
per verified admission on macOS arm64 with Node 24.24.0. Runs with four,
eight (`--profile`) and sixteen voters gave the same per-file result.
The sixteen-voter run totaled 196,608 bytes and 112 changes on each backend.
The totals exclude temporary journals and the separate reservation checkpoint. They
do not measure physical disk writes, sync calls or allocated disk space.
Older reports omit this section.

### Where admission time goes

Use `--profile` with sequential `--new` to measure how service work changes
as the history grows. Both stores still require every verified receipt and
the final ordered history.

```sh
node tests/measure-poll.ts --new 8 --profile
sh deploy/test-postgres.sh deploy/postgres/measure-poll.ts --new 8 --profile
```

The [profiler](../../tests/measure-poll-profile.ts) reports calls and total
wall milliseconds per stage in `admissionProfile.firstHalf` and `secondHalf`.
Divide by that half’s `cast.calls` for cost per ballot. The second half
gets the extra ballot for odd counts. Only successful new service calls
contribute. HTTP transport, separate head requests, client checks and
probes stay outside these times. An unused CLI operation has zero calls.
For each half of the sequential Linux profile, the [report checker](../../tests/check-poll-load.ts)
requires two proposals and one confirmation per fresh ballot. It accepts
either a repeated prefix check or reuse, so the two paths can be compared.
Separate [service tests](../../tests/test_poll_recording.ts) check call order
and the two signing callbacks on each individual cast.

For a fresh supervised ballot, two independent Lean processes check the
prior history. The recorder also checks the submitted ballot. The
profiler partitions the time from each launch to its first complete
reply line into three intervals so each millisecond counts once.

| Field | Work in progress |
| --- | --- |
| `proposal-stream-prepare-only` | Only the signer is preparing the history |
| `recording-stream-proposal-only` | Only the recorder is checking the proposal |
| `proposal-overlap` | Both checks are running |

After the journal records the reservation, `proposal-stream-finish`
measures the signer’s ballot dispatch through process close.
`recording-stream-confirm` runs from the signed note finishing its write
to the recorder process closing. The recorder can start work before
the write finishes. Each signing callback includes its synchronous
`signing-input` call. Database work, journal writes, the note write and
other unmeasured host time contribute to `other`.

The profiler checks the order on each successful cast. An earlier
[Linux run](poll-48824228036/README.md) used one recorder stream and a
separate `propose-recording` command after reservation. Older runs
used two standalone proposals and a `check-recording` confirmation.

On 11 December 2026 a shared Apple silicon host ran the service at `6d4e348`
with Node 24.24.0 and native verifier SHA-256
`07a694bac6742c6e8d60349cc0ccc569d4934422cc0aae7532d2702bedde39f4`. These are mean
milliseconds per new ballot, grouped by the first and last four admissions.

| Stage | Calls per ballot | SQLite 1–4 | SQLite 5–8 | PostgreSQL 17.12 1–4 | PostgreSQL 17.12 5–8 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Whole service cast | 1 | 3306 | 4348 | 3048 | 3743 |
| `propose-recording` | 2 | 817 | 1231 | 808 | 1006 |
| `check-recording` | 1 | 905 | 1121 | 755 | 988 |
| `verify-window` | 1 | 475 | 582 | 379 | 518 |
| `verify-admission-prefix` | 1 | 734 | 1064 | 687 | 922 |
| Prepare checkpoint, verify both parts and finish | 4 | 222 | 217 | 226 | 177 |
| Intake and witness signing | 2 | 96 | 93 | 93 | 70 |
| Other service work | 1 | 56 | 40 | 101 | 63 |

Both the coordinator and the independent admission signer reconstructed
the proposal. In the SQLite sample that pair grew by about 413 ms per
ballot, followed by the retained-prefix check at 329 ms. On PostgreSQL
the prefix and recording checks each grew by about 235 ms. The small
samples help locate repeated work. They do not establish capacity or
isolate the cost of storage.

After [reusing the confirmed clock report](../spec/submission-wire.md#reuse-a-confirmation-report),
the same commands verified all eight receipts on each store with native verifier
SHA-256 `5c39845f1ce957dce0d4915ba9526729b4649a21a56d40e3a3e13d10b4f16382`.
In each half, all four casts together made zero separate `verify-window` calls,
eight proposals, four recording checks and four retained-prefix checks.
These counts cover the timed casts. Startup, head reads outside the cast and
recovery can still require fresh verification. Host load varied between runs,
so the evidence here is the eliminated replay.

### Reuse the exact committed append

The [prefix theorem](../../SafeVote/Format2/RecordingPrefix.lean) applies to
the two exact packets under the same pins. The local service can therefore
retain a winning append without asking Lean to replay this pair again.
The [supervisor test](../../tests/test_poll_recording.ts) observes both
independent proposal calls, the confirmation and the exact retry.

On Apple silicon with the same verifier, four new SQLite ballots took eight
proposal calls and four confirmations. Separate prefix calls fell from four
to zero. Two PostgreSQL ballots took four proposals, two confirmations and
zero separate prefix calls. All receipts and the final order verified.
Elapsed times varied under concurrent builds. The
[Linux comparison](#sixteen-voters-after-append-reuse-under-linux-limits)
separates prefix checks from the remaining work.
[Changed input tests](../../tests/test_prefix.ts)
still require the full check, including a different witness note over the
same root.

### Competing for one head

Add `--race W` to send up to W different ballots against the same
verified head. Choose 2–8 lanes and at least that many voters.

```sh
node tests/measure-poll.ts --new 4 --race 3
sh deploy/test-postgres.sh deploy/postgres/measure-poll.ts --new 4 --race 3
```

The test driver controls every participant. It waits for all replies and
requires exactly one accepted ballot per round. The other requests must
receive an explicit pending or stale-head conflict. Before trying those
unchanged submissions against the next head, it verifies the winner’s
receipt in Wasm. An uncertain delivery stops the run. A voter with a
lost reply still needs the [recovery checks](../spec/submission-wire.md#compare-two-histories-after-an-interrupted-submission).

The final native check follows the observed commit order. Race timing
includes the receipt checks between rounds. The report gives their
total time separately. Compare elapsed times only within the same mode.

In a shared-host smoke test on 11 December 2026, both stores accepted
four distinct ballots in nine attempts. All five conflicts in each run
were pending. A separate probe exercised a stale head. SQLite took
17.341 s including 8.505 s of receipt checks. PostgreSQL 17.12 took
22.650 s including 9.305 s of checks. The final independent replay and
disconnect probes ran outside those intervals.

### Run with Linux poll limits

In [Container rehearsal](https://github.com/SafeVote/safevote/actions/workflows/container.yml)
choose **Run workflow** and select a workload. Plain counts (8 or 16)
run sequentially. The `-race` choices use three lanes. Choose `8-profile`
or `16-profile` for a separate sequential run with [admission stage
timings](#where-admission-time-goes) and [supervisor memory readings](#resource-boundaries).
Choose `8-uploads` or `16-uploads` for the [concurrent upload probe](#concurrent-uploads),
or `24-arrivals` and `24-arrivals-2s` for [distinct ballots on a fixed schedule](#independent-arrivals-on-a-growing-history).
The default is off.

After the image tests, the runner starts one local supervisor
per database under the same CPU, memory and task limits as the poll.
This measures the host build separately from the two image rehearsals.

Each transient service runs as the ordinary runner user. With [systemd
delegation](https://www.freedesktop.org/software/systemd/man/latest/systemd.resource-control.html#DelegateSubgroup=)
the driver and poll occupy separate cgroup v2 subgroups. The poll gets
two CPUs’ worth of time, 2 GiB of memory, no swap and 512 tasks. Its
children share the limits from fixture generation onward. The HTTP
driver, sampler, independent receipt checks and PostgreSQL server run
outside that subgroup. Each sample checks membership and all four limits.

Download the `poll-load-<workload>-<attempt>` artifact within 14 days for one aggregate JSON
report per completed store. The runner tries both stores and keeps each
validated report even if the other store fails. Either failure fails the job.

`newBallots.pollCgroup` gives CPU, throttling
and limit-event deltas bracketing the timed casts and head reads. Race
mode includes the waits for receipt checks, which run outside the poll
group. `pollCgroupBeforeShutdown` includes setup and the overload and
recovery probes as well. Its peak covers the whole poll cgroup.
In profile mode, compare `supervisorMaxRssBytes.beforeUpload` and
`afterUpload` to see if the 16 MiB probe set a new peak in the Node
supervisor alone. The measurements overlap, so do not add them.

### One valid cast alongside five damaged copies

For a local eight-voter trial, run each command once without `--mixed`
as a sequential control and once with it. The driver uses a fresh synthetic
election each time and accepts no destination argument.

```sh
SV_LOAD_MEMORY=1 node tests/measure-poll.ts --new 8 --mixed
SV_LOAD_MEMORY=1 sh deploy/test-postgres.sh deploy/postgres/measure-poll.ts --new 8 --mixed
```

After seven ordinary admissions, the driver holds two incomplete uploads
and five differently damaged copies of the eighth ballot. A cast one byte
over the remaining allowance must get 503 while a head read still succeeds.
Staging the valid cast then fills all eight slots and exactly 32 MiB of
declared request sizes. A head read must now get 503. Both refusals must
request a one-second wait. The incomplete uploads send only one byte each.

The driver releases the last byte of the six ballot requests together.
It requires five 422s and one 200, then checks the independent signer
preparations and samples the service tree before disconnecting the two
held uploads. The normal receipt, final tracker order, exact retry, storage
and disconnect checks still run. The extra refusals belong to
`newBallots.mixedWave` and are excluded from `probes`.

For the [Linux quota check](../open-work.md#arith-09), choose `8-mixed`
in the container rehearsal. Its `--new 8 --mixed-full` variant completes
both large uploads too. The driver checks seven refused bodies, two busy
probes and one successful cast. All eight preparation handles must close
and only one may dispatch a signature. The report separates CPU and
resource counters for this wave from those for the seven prior admissions.
The checker requires all eight receipts, successful recovery and no
remaining verification children.

These 11 December 2026 samples used the service at `cfe5f403`, Node 24.24.0
and PostgreSQL 17.12 on a shared 18-core Apple silicon Mac. The reports
identify the same native verifier. Each run verified all eight receipts.

| Store and reports | Ordinary cast median, ms | Eighth cast under pressure, ms | Refusal median, ms | Sampled poll tree peak, MiB | Whole-run poll CPU, s |
| --- | ---: | ---: | ---: | ---: | ---: |
| [SQLite control](poll-mixed/sqlite-plain.json) | 585 | — | — | 209 | 16.74 |
| [SQLite mixed](poll-mixed/sqlite-mixed.json) | 1,001 | 1,735 | 1,290 | 639 | 28.63 |
| [PostgreSQL control](poll-mixed/postgres-plain.json) | 1,525 | — | — | 215 | 23.50 |
| [PostgreSQL mixed](poll-mixed/postgres-mixed.json) | 1,447 | 2,861 | 2,125 | 627 | 29.44 |

Control peaks cover eight sequential admissions. Mixed peaks cover only
the six simultaneous requests, about three times the corresponding control
peak. Mixed ordinary medians cover the first seven casts. CPU includes
setup and later probes. The increases of 11.89 and 5.94 CPU seconds cannot
be attributed solely to refusals from one run per case on a shared host.

The [test counter](../../tests/measure-poll-mixed.ts) saw six preparations
open together, one signing dispatch and six completed closes on each store.
Six became ready on SQLite and five on PostgreSQL. Their overlapping
lifetimes summed to 8.12 and 12.29 seconds respectively, including 11.70
and 102.59 ms spent awaiting close. Both runs peaked at 12 sampled children
and had zero in the first check after replies. That check took 36 and 37 ms
respectively, including the diagnostic round trip and process scan.

The 21 and 35 tree samples include the supervisor and exclude PostgreSQL
and the driver. Sampling can miss brief peaks and count shared pages twice.
Two slots held incomplete bodies, so only six reached verification.

#### All eight bodies under the Linux quota

On 11 December 2026, both stores completed the eight-body trial under the
two-CPU, 2 GiB, no-swap and 512-task poll limits. The Linux x86-64 runner
used Node 24.24.0 and PostgreSQL 18.7. The seven earlier sequential casts
had median latencies of 696 ms on SQLite and 710 ms on PostgreSQL.
[Container rehearsal 48840604331 at `574c2e98`](https://github.com/SafeVote/safevote/actions/runs/48840604331)

| Store | Valid cast, s | Seven refusals, median / max s | Wave CPU, s | Throttled periods | Preparations ready / peak open | Peak sampled poll children | Whole-run poll cgroup peak, MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| SQLite | 4.48 | 3.89 / 4.09 | 8.53 | 40 of 45 | 4 / 8 | 16 | 644.7 |
| PostgreSQL | 4.54 | 4.18 / 4.40 | 8.82 | 41 of 45 | 5 / 6 | 12 | 472.4 |

Both runs reserved exactly 32 MiB. The over-budget cast and the head read
at eight active slots each got 503. Once the eight bodies completed,
the valid ballot got 200 and the seven damaged submissions got 422.
All eight independent history preparations started and closed. Only the
valid ballot dispatched a signature. The first cleanup check saw zero
remaining children in both runs. The following head read took 3.02 ms
on SQLite and 6.47 ms on PostgreSQL. Each run verified all eight receipts
and completed the later retry and head read without another refusal.

Neither poll cgroup recorded a memory-limit, OOM or task-limit event.
CPU throttling affected nearly every period in this single wave per store.
The timings cover one synthetic history at the current limits.

Both reports passed `node tests/check-poll-load.ts STORE 8-mixed` with the
corresponding JSON on stdin. The downloaded ZIP had SHA-256
`fe8e03197d1b77681a016d93c3ba87781b24fad07121a0f3b9bbbdf02ded74ef`.
[Workflow artifact 16554004267](https://github.com/SafeVote/safevote/actions/runs/48840604331/artifacts/16554004267)

### Concurrent uploads

The [equal-byte comparison](upload-stages-1f82eed4/README.md) ran both readers and both stores on one Mac. It traces buffering, decoding, verification and overlap for the same two 16 MiB requests in sequence and together.

To measure two large requests at the same time, run the following commands
after setup or select an `-uploads` workload in Container rehearsal. This
mode replaces the single large upload after the sequential ballot run.
It records supervisor memory automatically and leaves stage profiling off.

```sh
node tests/measure-poll.ts --new 8 --uploads
sh deploy/test-postgres.sh deploy/postgres/measure-poll.ts --new 8 --uploads
```

The driver opens two separate connections. Each declares up to 16 MiB
of **wire bytes**, including the JSON envelope and base64 text. Their
combined length is within six bytes of the 32 MiB budget. One synthetic
submission is filled with `0x00`, the other with `0x01`. Both are invalid
ballots.

The driver sends all but the last byte of each body. A small retry that
would fit beside either upload alone must receive 503 with a one-second
retry interval. A head read must still return the exact current history.
The driver then completes both uploads and requires two 422 responses.
After the separate eight-socket disconnect probe, the original receipt
and current history must match byte for byte, with no new signature.

Compare `supervisorMaxRssBytes.beforeUpload` and `afterUpload` for the Node
process. Under Linux quotas, `concurrentUploads.pollCgroup` records the
whole poll’s cumulative peak at each boundary (`beforePeakBytes` and
`afterPeakBytes`) and counter changes during the probe. Either peak may
already have been set during setup. These readings overlap and do not
isolate allocations. The single-upload probe uses fewer wire bytes, so a
difference between the two modes cannot establish the cost of concurrency
alone.

On 11 December 2026 UTC, a two-voter smoke run on macOS arm64 with Node
24.24.0 passed the upload and recovery checks on SQLite and PostgreSQL
17.12. Both probes held 33,554,430 wire bytes across the two connections.
The supervisor’s RSS high-water mark rose by 222.4 MiB on SQLite and
198.4 MiB on PostgreSQL. The host did not enforce Linux poll limits.

### Concurrent uploads under Linux limits

The [11 December 2026 UTC run](https://github.com/SafeVote/safevote/actions/runs/48786636182/job/149988599404)
at `a9d8b9b` verified all eight receipts and their order on both stores
before the upload probe. The Linux x86-64 runner used Node 24.24.0 and
verifier SHA-256 `791871706744ab7a1eab403c177965224f4412feb30ec38a9cd835ba7ec76dac`.

The two requests reserved exactly 33,554,432 wire bytes. The eight-voter
run reached log size 15, compared with 9 in the two-voter macOS run.
The extra digit in each JSON envelope filled the last byte left by the
four-byte base64 groups. Both runs used the same limit.

| Store | Supervisor RSS peak increase | Poll cgroup peak before → after | Time to both 422 replies after final bytes | Retry and head read after disconnect |
| --- | ---: | ---: | ---: | ---: |
| [SQLite](poll-48786636182/sqlite.json) | 196.1 MiB | 198.0 → 300.5 MiB | 319 ms | 2.201 s |
| [PostgreSQL 18.7](poll-48786636182/postgres.json) | 164.7 MiB | 201.7 → 268.5 MiB | 413 ms | 2.217 s |

On each store the extra cast received 503 while a head read succeeded.
Neither poll saw CPU throttling during the upload probe or recorded a
memory or task limit event during the run. After eight stalled requests
disconnected, the first retry succeeded without another signature.
The two memory readings cover different resources and overlap.

### Upload reader comparison under Linux limits

The [repeat on 11 December 2026 UTC](https://github.com/SafeVote/safevote/actions/runs/48793402759/job/150012127549)
at `7e00a8bc` used the revised [request reader](../../remote/format2/routes.ts).
It matched the [earlier run](#concurrent-uploads-under-linux-limits) at
`a9d8b9b` on workload, Node version and record size. Both stores verified
eight receipts in order before the two uploads reserved 33,554,432 wire
bytes. The supervisor’s peak RSS rose less on both stores.

| Store | Supervisor peak RSS increase, earlier → repeat | Repeat poll cgroup peak before → after uploads | Time to both 422 replies after final bytes | Retry and head read after disconnect |
| --- | ---: | ---: | ---: | ---: |
| [SQLite](poll-48793402759/sqlite.json) | 196.1 → 157.4 MiB | 198.6 → 289.5 MiB | 243 ms | 2.151 s |
| [PostgreSQL 18.7](poll-48793402759/postgres.json) | 164.7 → 134.0 MiB | 205.2 → 253.3 MiB | 330 ms | 2.160 s |

On both stores the competing cast received 503, the head read succeeded
and the first retry after disconnects returned the original receipt.
Neither upload probe saw CPU throttling. Neither poll recorded memory or
task limit events. The supervisor and poll-group peaks overlap.

The measurement code was unchanged. The repeat used a different native
verifier, SHA-256 `1cb153a920a415bea23ac2f9e26e1875e9d7f85b89a64c4d4ab78113707b11a7`.
One run per revision on separate runners cannot isolate the reader’s
contribution or establish an upper bound on memory use.

Compare the two retained runs directly with Node from the repository root.

```sh
for store in sqlite postgres; do
  node tests/compare-poll-uploads.ts \
    "docs/measurements/poll-48786636182/$store.json" \
    "docs/measurements/poll-48793402759/$store.json"
done
```

The [comparison tool](../../tests/compare-poll-uploads.ts) checks both
reports with the [workload validator](../../tests/check-poll-load.ts).
It requires matching store, host settings, voter count, history sizes and
wire bytes. It prints the memory readings in bytes and flags different
verifier digests with `sameVerifier` set to `false`. The tool trusts the
supplied files. Verify downloaded artifacts separately.

### Upload reader comparison on macOS

On 11 December 2026 UTC, we ran these commands once at `a63d627c` and
twice with the revised [request reader](../../remote/format2/routes.ts).
Each run used a fresh two-voter rehearsal on macOS arm64, Node 24.24.0
and the same prebuilt verifier (SHA-256
`5c39845f1ce957dce0d4915ba9526729b4649a21a56d40e3a3e13d10b4f16382`).

```sh
node tests/measure-poll.ts --new 2 --uploads
sh deploy/test-postgres.sh deploy/postgres/measure-poll.ts --new 2 --uploads
```

The reader fills one buffer for a declared body length and avoids
re-encoding the large final submission string when checking JSON syntax.
The two simultaneous requests reserved 33,554,430 wire bytes in total.
Every run verified both receipts, rejected both uploads and recovered the
original receipt and latest history after disconnects.

| Store | Supervisor peak RSS increase before the change | After, run 1 | After, run 2 |
| --- | ---: | ---: | ---: |
| SQLite | 240.2 MiB | 197.4 MiB | 167.6 MiB |
| PostgreSQL 17.12 | 195.2 MiB | 162.2 MiB | 176.2 MiB |

Each value is the increase in the Node supervisor’s lifetime RSS high-water
mark across the upload probe. An earlier peak can mask allocations. These
few samples do not establish a memory bound. The
[Linux comparison](#upload-reader-comparison-under-linux-limits) used
eight voters and the poll’s resource limits.

### Independent arrivals on a growing history

After setup, choose the command for your local database.

```sh
node tests/measure-poll.ts --new 24 --arrivals 4000
sh deploy/test-postgres.sh deploy/postgres/measure-poll.ts --new 24 --arrivals 4000
```

The driver schedules one distinct, pre-signed ballot every four seconds
for 96 seconds, starting immediately. It uses the last head whose bytes
matched a winning reply. At most three clients are in flight, including
the matching head reads. Each timer is relative to the original start.
The driver skips a slot if it is a full interval late or all clients are
busy. Neither event causes a catch-up burst. For shorter local trials,
choose 2–24 voters and intervals of 250–5,000 milliseconds.

In `newBallots.arrivals`, divide `completedInWindow` by 96 to get the rate
of matching cast and head replies before the deadline. `completed` also
includes requests that finished during `drainMs`. The report separates
pending and stale-head conflicts, busy replies and missed client slots.
The driver verifies every scheduled winner with the browser core before
trying any refused or skipped ballot in a separate serial pass. An
uncertain reply aborts the trial. A final independent replay checks all
24 trackers in order, followed by upload and recovery probes.

The admission timer (`elapsedMs`) and poll counters include the window,
drain, scheduled receipt checks (`receiptCheckMs`) and serial casts.
The driver then records the cost of sampling the poll (`postBatchSampleMs`),
checking the remaining receipts in Wasm (`serialReceiptCheckMs`) and
replaying the final history and checking tracker order (`finalReplayMs`).
`endToEndMs` runs from the first scheduled slot through those checks.
It excludes setup and the later probes. The full-batch rate includes
serial completion and cannot measure the offered load alone.

The Node driver loads the public Wasm file once before the schedule and
starts a fresh reactor for each receipt. In `receiptWasm`, `scheduled` and
`serial` each report the receipt count, total reactor setup (`setupMs`)
and total direct `checkPending` time (`verifyMs`). Setup includes compilation,
import and ABI checks, instantiation and startup. The engine may cache
compiled code. `firstSetupMs` is part of scheduled setup. Both stages are
already inside their receipt timers, which also cover packet preparation
and matching the result to the expected tracker and head. This trial
uses no browser worker.

The supervisor measures the time a reservation stays pending in the
independent journal. `pendingSlots.scheduled` covers winners from the
scheduled requests, including late completions. `pendingSlots.serial`
covers the remaining ballots. Each reports the count, total, median,
95th percentile and maximum in milliseconds. With no serial work, the
total is zero and the percentiles and maximum are null.

The [test observer](../../tests/measure-poll-slots.ts) timestamps each
successful journal transition under the primary lock. `reserveToWinnerMs`
sums the time from durable reservation to retention of the verified note.
This includes signing and verification while the lock is released.
`winnerToAckMs` sums the remaining time through primary commit, readback
and journal acknowledgment. Together they account for `totalMs`.
These intervals overlap the driver’s cast times. They exclude initial
proposal checks and delivery of the HTTP reply. They do not measure
continuous database lock time.

Within each group, `beforeWinnerMs` breaks down `reserveToWinnerMs` for
the winning casts. It times the signer’s final ballot check (the full independent proposal in older runs),
checkpoint preparation, intake and witness callbacks, both part checks
(combined), checkpoint assembly and `recording-stream-confirm`. Only the
confirmation phase of the service’s stream falls inside the reservation.
The first measurements below used a separate `check-recording` process.
Each key callback includes its signing-input check. `other` is the remaining
wall time, including journal writes and waits. Concurrent proposals have
their own contexts and do not contribute to the winner’s command totals.

The [container workflow](../../.github/workflows/container.yml) offers both schedules under the same Linux poll limits for each store.

| Manual workload | Ballots | Interval | Window | Offered per second |
| --- | ---: | ---: | ---: | ---: |
| `24-arrivals` | 24 | 4 s | 96 s | 0.25 |
| `24-arrivals-2s` | 24 | 2 s | 48 s | 0.50 |

The [validator](../../tests/check-poll-load.ts) takes the interval from the requested workload and checks the rate and window independently of the report. Both schedules allow three requests in flight. Compare the number completed by each deadline, then account separately for drain time, serial retries and receipt checks.

The [local SQLite trial](poll-24-macos/sqlite.json) on macOS arm64 with
Node 24.24.0 sent all 24 ballots. Nineteen casts and matching head reads
finished in the 96-second window. One more finished 1.438 seconds later.
Four met a pending request and received HTTP 409. No client missed a
scheduled start or received a busy response during that window.

The driver then spent 133.453 seconds checking those 20 receipts locally.
Sending the remaining four ballots in sequence took another 21.245 seconds.
The final replay verified all 24 receipts in order. The history grew from
190,374 to 388,735 bytes. The serial pass and verification time are
separate from the offered arrival rate. This single run on a shared Mac
does not establish service capacity.

### Where one pending ballot spent its time

On 11 December 2026, `--new 3 --arrivals 250` on macOS arm64 with Node
24.24.0 produced one scheduled winner per store. Each of the other two
requests met an occupied slot and completed in the serial pass. All three
receipts verified on each store. These times in milliseconds cover just
the first winner. The host was also running other builds.

| Interval | SQLite | PostgreSQL |
| --- | ---: | ---: |
| Reservation through verified note | 1,233.61 | 1,156.35 |
| Of which, signer’s independent proposal check | 318.48 | 298.41 |
| Of which, final recording check | 598.15 | 558.48 |
| Verified note through acknowledgment | 3.97 | 9.99 |

At this baseline the [recording check](../../SafeVote/Format2/Recording.lean) replayed the
original and extended histories. It accounted for 48% of the first interval
on both stores. Keep the signer’s independent check when investigating
repeated work inside the final replay. Repeat under Linux limits before
drawing conclusions about service capacity. The native verifier SHA-256
was `14dd481a6e8ebafc67e05761ec77623f6a0bd35c80df58058d42c41ca26a0036`.

### Reusing the verified account scan

A ballot confirmation starts by checking the history and the proposed vote.
The first optimization at `3853c0fb` allowed Lean to
[extend the checked account table](../../SafeVote/Format2/AdmissionAppend.lean)
while it verified the new signed timeline on histories with a fixed
definition and credentials. The signer still makes an independent check.

On 11 December 2026, we ran the same signed requests through two native
builds on an Apple M5 Max with Node 24.24.0. All 40 responses matched
byte for byte, including the returned histories. Times are medians in
milliseconds for one successful `check-recording` call.

| Ballots including this one | Full replay | Reuse | Reduction |
| ---: | ---: | ---: | ---: |
| 1 | 430.44 | 394.46 | 8.4% |
| 2 | 490.54 | 426.06 | 13.1% |
| 4 | 619.89 | 495.29 | 20.1% |
| 8 | 865.67 | 617.53 | 28.7% |

After `make poll-cli`, run
[`node tests/measure-recording.ts BEFORE AFTER`](../../tests/measure-recording.ts)
with paths to both executables. The driver prepares an eight-voter roll,
warms each build once per history size and alternates execution order over
four measured pairs. Each sample includes process startup and standard
input and output. Setup, proposal generation and signing happen outside
the timer. The [samples and executable digests](recording-paired.json)
describe this local comparison. Service capacity needs a separate run
with competing requests and a database.

#### After extending the proof to changed histories

We repeated those same four workload sizes with the build that also
handles earlier credential replacements and definition amendments.
[The second set of samples](recording-general-paired.json) again covers
ordinary ballots with fixed rules. All 40 replies matched byte for byte.

| Ballots including this one | Full replay (ms) | Reuse (ms) | Reduction |
| ---: | ---: | ---: | ---: |
| 1 | 434.95 | 393.09 | 9.6% |
| 2 | 485.18 | 421.74 | 13.1% |
| 4 | 612.37 | 484.49 | 20.9% |
| 8 | 927.57 | 665.48 | 28.3% |

Separately, we sent each invocation from the [recording](../../tests/test_recording.ts)
and [reissue](../../tests/test_reissue.ts) tests to both executables.
All 29 successes and 49 refusals agreed on the exit status and every
output byte. Those tests include signed rule changes, two competing
ballots after credential replacement and a stale credential attachment.
They check correctness on those histories. Their timings were not collected.

### Credential reissue

The [paired reissue driver](../../tests/measure-reissue.ts) uses two signed
fixtures with a `void-earlier` change. It verifies the proposed text and
the expected next history outside the timer. Run `make poll-cli`, then
`node tests/measure-reissue.ts BEFORE AFTER` with the two native builds.

On 11 December 2026, all 20 [reissue replies](reissue-paired.json) and 40
[ordinary recording replies](recording-with-reissue.json) agreed byte for byte.
The build that reused the account table took 375 ms at lock compared with
384 ms for full replay. After two ballots and two definition changes the
medians were 869 and 817 ms respectively. Individual samples in the latter
comparison ranged from 657 to 943 ms. This run on a shared Mac did not
establish a consistent speed change.

We also ran the same inputs from both test suites through both executables.
An isolated rerun matched all 178 process calls on status and output,
including 35 reissue calls, 54 ballot recording calls and 89 setup and
verification calls. The first count included unrelated concurrent calls.
The [reissue cases](../../tests/test_reissue.ts) include a return to the
original credential, changed attachments and competing reasons for refusal.

### Reusing the locked definition and ceremony

The first rows of a verified history contain the key holders’ ceremony.
Appending a ballot or a credential change leaves those rows intact.
[Lean proves](../../SafeVote/Format2/DefinitionTimeline.lean) that reusing
the checked definition and ceremony within this command gives the same
result as checking both again. Each command still verifies the original
history and authenticates the new timeline.

On 11 December 2026 we compared two native builds on a shared M5 Max Mac
with Node 24.24.0. Both already reused the checked account table. The
second also reused the definition and ceremony. These are median wall
times in milliseconds, including process startup and transfer.

| Command and history | Before | After |
| --- | ---: | ---: |
| Record ballot 1 | 398.86 | 300.22 |
| Record ballot 2 | 428.87 | 329.50 |
| Record ballot 4 | 491.41 | 396.32 |
| Record ballot 8 | 613.26 | 519.68 |
| Reissue at lock | 370.07 | 277.42 |
| Reissue after two ballots and two rule changes | 658.15 | 564.86 |

Run `node tests/measure-recording.ts BEFORE AFTER` and
`node tests/measure-reissue.ts BEFORE AFTER` after `make poll-cli`.
The [recording samples](recording-ceremony.json) and
[reissue samples](reissue-ceremony.json) include binary digests.
Each case used one warm-up pair and four measured pairs with alternating
order and identical signed input. All 60 replies matched their expected
results and agreed byte for byte within each case. A separate comparison
against the build before account reuse for reissue matched all 178 calls
from the recording and reissue suites, including refusal status and output.
These short runs measure local commands. The service also waits for
independent signers, storage and receipts.

#### Measure each stage of an append

Run `make poll-cli`, then `python3 -IB scripts/append-profile/build.py`
from the repository root. The [builder](../../scripts/append-profile/build.py)
adds timers to temporary copies of generated C. It uses the existing Lake
link inputs and deletes the second executable on exit. The regular build
contains no probes. Use this on a single synchronous native command.

The [driver](../../tests/profile-append.ts) checks the reply against the
expected history, compares all output bytes and checks the call count for
each stage. The [11 December profile](append-phases.json) covered four
cases with 20 paired calls including warm-ups. Each instrumented call
verified the original timeline once, replayed the ceremony once, scanned
the original accounts once and verified the extension once.

| Mean ms per check | Ceremony | Prior ballot scan | Extended timeline |
| --- | ---: | ---: | ---: |
| Record ballot 1 | 95.9 | 0.1 | 70.6 |
| Record ballot 8 | 97.3 | 216.0 | 69.9 |
| Reissue at lock | 96.5 | 0.1 | 71.2 |
| Reissue after two ballots and two rule changes | 95.9 | 62.1 | 182.6 |

The table uses inclusive means over four timed calls per case. Nested
stages overlap in the raw report. Exclusive times subtract only the
instrumented children. The wall-time difference includes changes in
compiler optimization, scheduling and I/O. Use the ordinary builds above
for end-to-end comparisons. These measurements cover public verification
and provide no evidence about the timing of secret operations.

### Reusing the election lock signatures

The [append proof](../../SafeVote/Format2/DefinitionTimeline.lean) now
requires the same roll head, lock body, locked definition and ceremony
inputs. It also requires one identical new row at the end of both the
parsed rows and the raw log. The first verification authenticates the
election lock. The extension checks its position and type, the fresh note,
witnesses, root, attachments and amendments.

We repeated the paired procedure above with and without reuse of the
lock signatures. Each row compares adjacent builds in this run on the
same shared Mac. Machine load changed between runs, so compare within a
row. The [recording](recording-lock.json) and [reissue](reissue-lock.json)
files contain every measured pair and the binary digests.

| Command and history | Before (median ms) | After (median ms) |
| --- | ---: | ---: |
| Record ballot 1 | 371.24 | 293.38 |
| Record ballot 2 | 365.55 | 298.25 |
| Record ballot 4 | 421.12 | 363.62 |
| Record ballot 8 | 628.52 | 538.82 |
| Reissue at lock | 369.57 | 298.25 |
| Reissue after two ballots and two rule changes | 673.92 | 619.94 |

All 60 timing replies matched. The isolated suite comparison matched
exit status and all output on 119 successes and 59 refusals. Both
builds emitted 4,366,103 bytes on standard output and no diagnostics.
The signer's separate proposal checks remain in place.

### Checking one new timeline row

A ballot or credential append preserves every previous entry and amendment
body. [Lean proves](../../SafeVote/Format2/DefinitionTimeline.lean) that the
old scan already consumed every body. Checking just the new row returns
the same view or refusal. The command still checks the original history,
new witnessed checkpoint, root, attachment positions and duplicate IDs.

The same paired driver ran on a busy M5 Max on 11 December 2026. The
[reissue samples](reissue-scan.json) and [recording samples](recording-scan.json)
include individual timings and binary digests. Medians include process
startup. Both versions already reuse the election lock.

| Command and history | Before (ms) | After (ms) |
| --- | ---: | ---: |
| Record ballot 1 | 330.37 | 331.67 |
| Record ballot 2 | 376.15 | 371.22 |
| Record ballot 4 | 489.24 | 487.20 |
| Record ballot 8 | 654.54 | 680.12 |
| Reissue at lock | 319.98 | 309.85 |
| Reissue after two ballots and two rule changes | 680.32 | 517.17 |

Only the last case had amendments. It saved 163 ms in this run.
The remaining cases showed no consistent improvement. All 60 timing
replies matched. In an isolated comparison using the same two executables,
all 119 successes and 59 refusals agreed on status and every output byte.

### Where a 24-voter append spends its time

Run `python3 -IB scripts/append-profile/build.py --long` after `make poll-cli`.
The [extended profile](append-phases-long.json) uses one fixed roll with 24
different voters, then the two reissue fixtures. Each proposal and each
confirmation gets one warm-up pair and four timed pairs. The 120 native
replies agreed byte for byte within each case. Each of the 60 instrumented
calls met the expected counts for all 13 stages. The default profile uses
the eight-voter roll and also measures both commands.

The table gives mean milliseconds on a shared M5 Max on 11 December 2026
using the one-row timeline check. Wall times come from ordinary processes.
The scan and extension columns come from the instrumented partner.
Scheduling and the extra instrumentation affect these measurements.

| Ballot | Propose, wall | Prior scan in proposal | Confirm, wall | Prior scan in confirmation | Timeline extension |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 312 | 0.1 | 248 | 0.1 | 15 |
| 8 | 477 | 235 | 499 | 234 | 16 |
| 16 | 882 | 554 | 886 | 591 | 20 |
| 24 | 1,227 | 901 | 1,383 | 952 | 20 |

Ballot 24 has 23 predecessors. Both commands checked them independently.
A normal guarded service request also asks the signer to reconstruct its
own proposal. That separate invocation is outside these timings. The [new recording path](../spec/submission-wire.md#one-recording-attempt)
keeps one recorder process alive through the response to that exact
request. The signer continues checking the history independently. Measure
the two recorder exchanges separately to avoid charging signer time twice.

### Linux arrivals after ceremony reuse

The [archived Linux comparison](poll-48811450606/README.md) covers four
runs with the same arrival schedule. At `aafd2208` both stores finished 20
of 24 ballots within 96 seconds. One more finished after the deadline and
three needed a retry. All 48 receipt checks passed. Confirmation took
about 15% less time than in the previous run, while the total including
the driver’s receipt checks changed by less than a second. This build
preceded the changes to lock verification, timeline extension and the
recorder process.

### Linux arrivals with one recorder per ballot

The [next run](poll-48817584163/README.md) at `1fc79b26` completed all 24
casts and matching head reads per store within 96 seconds. At four seconds
between arrivals, even the slowest request finished before the next one.
The driver verified receipts and the final tracker order after the window.

| Poll measurement | SQLite | PostgreSQL |
| --- | ---: | ---: |
| Median cast | 1.978 s | 1.904 s |
| Time holding reservations across 24 ballots | 28.162 s | 27.495 s |
| Poll cgroup peak before shutdown | 276.7 MiB | 247.1 MiB |

The memory figures include the supervisor and its children. The driver and
the PostgreSQL server ran outside the group. The comparison spans separate
runners and changes to lock and timeline checks as well as the recorder.
At [two seconds between arrivals](poll-48824228036/README.md), each store
completed 16 of 24 casts and matching head reads in 48 seconds. SQLite
finished one more without a retry after the window. Seven requests on
each store retried after a pending reservation. PostgreSQL needed one
more retry after a stale head. All 48 receipts verified after the retries.
The two schedules used the same native executable on separate runners.

[Four local pairs](poll-signer-pairs/README.md) then compared the
serial and parallel independent checks. Median cast time fell in every
pair. Poll CPU rose in three. In the [Linux repeat](poll-48832375542/README.md), SQLite retries fell
from seven to one. PostgreSQL returned HTTP 500 during the scheduled
arrivals. A [subsequent paired Linux trial](poll-48846617756/README.md) completed all four arms and recorded child RSS and journal waits. Two concurrent casts later reproduced a [commit and acknowledgement race](poll-48832375542/README.md) on the failing revision. On a failed run, the [load harness](../../tests/measure-poll-slots.ts) now reports counts by admission phase and a fixed set of error categories. The per-request phase distinguishes a request that reached reservation from another request that observed its winner. The report omits voter IDs, packet bytes and database messages.

### One recorder process per ballot

Keeping the checked prefix alive cut median recorder time by 48–50% on
a shared Apple M5 Max. At ballot 24, proposal and confirmation together
took 1.11 seconds. The two standalone commands took 2.22 seconds.

| Ballot | Separate commands, ms | One process, ms |
| ---: | ---: | ---: |
| 1 | 629 | 318 |
| 8 | 1,127 | 571 |
| 16 | 1,703 | 885 |
| 24 | 2,219 | 1,107 |

The [11 December 2026 samples](recording-stream.json) record the executable
digest and host. Run `make poll-cli` then
`node tests/measure-recording-stream.ts` to [repeat the comparison](../../tests/measure-recording-stream.ts).
Each row used one warm-up pair and four measured pairs in alternating order.
The stream was faster in all 16 timed pairs. Both paths returned the exact
expected bytes and successful exit status for every pair.

Times include process startup and I/O. The benchmark sends a prepared
signed note as soon as it reads the proposal. A complete cast also includes
the independent signer, custody journal, storage and transport. Measure
those costs and peak memory under concurrent arrivals before estimating
how many voters a poll can serve.

### 24 arrivals under Linux poll limits

The [11 December 2026 run](https://github.com/SafeVote/safevote/actions/runs/48793877330/job/150013783945)
at `7f82ca07` sent all 24 ballots on each store. Six on each met a pending
reservation. Neither run skipped a slot or received a busy or stale-head
reply during the schedule. Both verified all 24 receipts and the final
tracker order.

| Store | Completed in 96 s | Completed during drain | Cast p50, first → last 12 | Check 18 scheduled receipts | Send remaining six | Batch elapsed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [SQLite](poll-48793877330/sqlite.json) | 18 | 0 | 2.771 → 5.246 s | 111.161 s | 36.209 s | 243.371 s |
| [PostgreSQL 18.7](poll-48793877330/postgres.json) | 17 | 1 | 2.821 → 5.287 s | 111.140 s | 36.441 s | 244.889 s |

The median winning cast rose above the four-second interval on both
stores. Neither poll recorded CPU throttling during the batch or a
memory limit event. The largest measured phase was checking receipts
in the driver, outside the poll’s CPU quota. These reports predate the
separate timings for checking the six serial receipts and replaying the
final history. Both steps ran after the batch timer stopped.

Both original reports passed the run’s validator and the stricter
accounting at `75aa45d2`. Each batch total was 0.01 ms above the sum
of its reported phases, within the rounding allowance.

### Separating Wasm startup from receipt verification

The [repeat at `d2a1240f`](https://github.com/SafeVote/safevote/actions/runs/48803987915/job/150049241072)
used the optimized receipt check and the earlier server recording code.
Each store took one arrival every four seconds. Of the 24, 19 completed
within 96 seconds and one finished during drain. The other four met a
pending reservation and succeeded on serial retry. The driver verified
every receipt and the final tracker order. Neither store reported a
skipped arrival, stale head, busy response or CPU throttling during admission.

| Store | Median cast, first → last 12 | Wasm setup | Receipt verification | Final replay | End to end |
| --- | ---: | ---: | ---: | ---: | ---: |
| [SQLite](poll-48803987915/sqlite.json) | 2.462 → 4.866 s | 0.916 s | 90.354 s | 1.237 s | 212.403 s |
| [PostgreSQL 18.7](poll-48803987915/postgres.json) | 2.338 → 4.456 s | 1.175 s | 91.050 s | 1.242 s | 211.600 s |

Setup and verification include all 24 fresh receipt checks, including the
four serial retries. Those checks ran sequentially in the driver. They
account for much of the end-to-end time. One voter runs just their own check.

For the 20 initial winners, SQLite spent 26.56 of 50.50 seconds between
reservation and the verified journal entry in `check-recording`.
PostgreSQL spent 26.85 of 48.34 seconds there. The same independent signer
check took 13.76 and 13.73 seconds respectively. These totals identify work
inside the occupied slot. The time for all 24 voter checks cannot explain
a pending-slot conflict.

### Linux arrivals after reusing the verified account scan

The [next Linux run at `3853c0fb`](https://github.com/SafeVote/safevote/actions/runs/48806665522/job/150058790469)
used the optimized recording check. It preceded the later changes to
credential reissue, the ceremony and the lock. The schedule and validator
were unchanged. Both stores again finished 19 of 24 casts and head reads in
96 seconds, one during drain and four on serial retry after pending
conflicts. All 24 receipts verified on each store.

The table compares the [previous run](#separating-wasm-startup-from-receipt-verification)
with this one. All times are seconds. The first three rows sum time across
the 20 initial winners **and** the four retries. Reserve through
acknowledgment includes the two preceding checks. The receipt row sums
verification in the driver, excluding Wasm startup.

| Stage | [SQLite](poll-48806665522/sqlite.json) | [PostgreSQL](poll-48806665522/postgres.json) |
| --- | ---: | ---: |
| Recording confirmation | 35.977 → 28.888 | 36.320 → 29.019 |
| Independent proposal check during reservation | 18.574 → 23.222 | 18.521 → 23.235 |
| Reserve through acknowledgment | 68.400 → 61.101 | 64.833 → 61.872 |
| Receipt verification | 90.354 → 101.116 | 91.050 → 100.984 |
| Final replay | 1.237 → 1.569 | 1.242 → 1.574 |
| End to end | 212.403 → 221.395 | 211.600 → 221.774 |

Confirmation time fell by about 20% on both stores. The run took longer
overall and needed the same number of retries. These were separate CI
runs, with several source changes between them. To isolate the effect of
one change, run both binaries on the same host with matched signed input.

### Profiling receipts in the installed verifier

On the 24th ballot, HACL* modular exponentiation appeared on about
80% of sampled stacks in two runs. This is the cost of checking the signed
evidence on the voter’s side, separate from recording time on the server.

| Ballots in history | [First run](receipt-profile.json) | [Repeat](receipt-profile-repeat.json) |
| ---: | ---: | ---: |
| 1 | 43.4% | 40.3% |
| 8 | 70.8% | 70.4% |
| 16 | 79.9% | 77.5% |
| 24 | 80.4% | 80.1% |

These are inclusive stack shares for
`Hacl_Bignum4096_32_mod_exp_consttime_precomp`. The two histories used
different synthetic keys and ballots. The [profile](../../wasm/README.md#profile-receipt-verification-locally)
used local Node 24.24.0 on a shared Apple M5 Max on 11 December 2026.
Both runs used the same stripped HACL* module. Host contention affected
elapsed times, especially the 16-ballot measurement in the first run.

The public range-proof check appeared on 67.2% and 66.9% of stacks at
ballot 24. It calls the power routine, so those percentages overlap.

### Joint powers in the public verifier

The [joint operation](../shared-core.md#public-response-products-in-the-browser)
reduced median verification time at every measured history length. Both
engines took about 24% less time at eight ballots. The public module grew
by 6,035 bytes to 4,551,286 bytes.

| Ballots | Chromium 158, separate → joint (ms) | WebKit 27.2, separate → joint (ms) |
| ---: | ---: | ---: |
| 1 | 836.8 → 747.4 | 841 → 745 |
| 2 | 1,057.3 → 902.9 | 1,059 → 899 |
| 4 | 1,515.9 → 1,211.2 | 1,501 → 1,208 |
| 8 | 2,401.0 → 1,827.7 | 2,380 → 1,809 |

The [paired samples](receipt-joint.json) include module hashes. On a shared
Apple M5 Max on 11 December 2026, [the driver](../../tests/measure-pending.ts)
ran with `--scale`, a warm-up and three timed passes, alternating which
worker ran first. Each pair received the same signed history. Every reply
matched across builds and the driver checked it against the expected ballot.
Worker startup was excluded. A [fresh profile](receipt-profile-joint.json)
at ballot 24 put 53.2% of sampled stacks in the joint operation and 20.9%
in individual HACL* powers. The earlier 80% figure describes the previous
two-power build.

A separate [width comparison](receipt-wide.json) kept the original
two-power calculation and rebuilt its adapter with 64-bit HACL* limbs.
The rebuilt 32-bit control matched the original binary. In Chromium the
64-bit variant took 3,000.5 ms versus 2,399.1 ms at eight ballots. Wider
limbs require 128-bit products in Wasm. The comparison measures the
whole check and does not isolate the cost of those products. Keep 32-bit
limbs for the browser. Device measurements remain open.

### Reusing receipt evidence in the browser

A voter who finds the exact signed ballot at the saved position can reuse
the [verified account transition](../spec/submission-wire.md#check-an-interrupted-submission)
when the definition has stayed the same since that position. The verifier
still checks every entry in the signed history. It avoids checking the
earlier ballots and the candidate a second time.

To repeat the [browser comparison](../../tests/measure-pending.ts), keep
copies of the two trusted `format2.wasm` builds. From the newer checkout run

```sh
make poll-cli wasm browser-install
node tests/measure-pending.ts before.wasm after.wasm
node tests/measure-pending.ts before.wasm after.wasm --scale
SV_ENGINE=webkit node tests/measure-pending.ts before.wasm after.wasm
SV_ENGINE=webkit node tests/measure-pending.ts before.wasm after.wasm --scale
```

The first run uses the signed amendment fixture. The second prepares eight
voters and checks the latest ballot as the history grows. Each offline
worker runs one warmup followed by three measured passes, alternating which
build runs first. The driver compares the raw responses and checks each
report against the expected position, tracker status, revision and head.
Timing includes the worker round trip and excludes fixture preparation,
worker startup and network traffic.

On 11 December 2026, Brave (Chromium 158.0.8127.108) and WebKit 27.2
returned identical reports on macOS arm64. Each pair below shows the
median milliseconds before and after the change on a shared build host.

| History | Saved position | Chromium | WebKit |
| --- | ---: | ---: | ---: |
| 1 ballot, fixed roll | 7 | 1,574.7 → 1,262.3 | 1,054 → 838 |
| 2 ballots, fixed roll | 8 | 2,135.7 → 1,491.7 | 1,496 → 1,053 |
| 4 ballots, fixed roll | 10 | 3,537.6 → 2,175.3 | 2,379 → 1,497 |
| 8 ballots, fixed roll | 14 | 6,491.0 → 3,586.3 | 4,137 → 2,380 |
| Amendment fixture, 8 entries | 7 | 1,841.1 → 1,463.4 | 1,467 → 1,167 |
| Amendment fixture, 10 entries | 9 | 3,123.2 → 2,138.8 | 2,092 → 1,525 |
| Amendment fixture, 13 entries | 12 | 3,972.3 → 2,986.7 | 2,609 → 1,930 |
| Earlier rules, 13 entries | 7 | 3,280.5 → 3,292.2 | 2,159 → 2,001 |

The last row still requires a second replay. Its 7% variation in WebKit
gives a sense of the noise in three samples. Repeat on idle hosts and
phones before setting a latency target. These are local checks. The server
obtains and confirms a signed checkpoint separately.

Raw observations and both module digests are available for Chromium
([fixed fixture](pending-amended.json), [growing history](pending-growing.json))
and WebKit ([fixed fixture](pending-webkit-amended.json),
[growing history](pending-webkit-growing.json)).

### Eight sequential voters under Linux limits

The [11 December 2026 run](https://github.com/SafeVote/safevote/actions/runs/48770731653/job/149933889683)
at `838088b` verified eight receipts and the final admission order
on each store. Each record grew from 155,267 to 221,388 bytes. The host
ran Node 24.24.0 on Linux x86-64. Both stores used verifier SHA-256
`979d723ca50accfea70e7d49d3f748d60fd2d1951e54ef05a96ec77d9ae338ca`.

| Store | Eight casts and head reads | First four casts, p50 | Last four casts, p50 | Poll peak, bytes | CPU periods throttled | Time throttled |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| SQLite | 31.163 s | 2.961 s | 4.338 s | 268,468,224 | 1 of 455 | 24.218 ms |
| PostgreSQL 18.7 | 31.408 s | 3.023 s | 4.404 s | 305,971,200 | 1 of 461 | 21.039 ms |

This run captured only the cumulative cgroup report. It includes
fixture generation, overload and recovery. Both runs recorded zero
memory-limit, out-of-memory and task-limit events. Neither peak includes
the external PostgreSQL server. Cast times increased in both second
halves. The following profile breaks down the extra work.

### Eight-voter admission profile under Linux limits

The [profile run](https://github.com/SafeVote/safevote/actions/runs/48777621591/job/149957491699)
at `f61e9f3` verified all eight receipts and the final order on both stores.
After [clock report reuse](../spec/submission-wire.md#reuse-a-confirmation-report),
neither store made a separate `verify-window` call during a timed cast.
Each cast still made two `propose-recording` calls, one `check-recording`
and one `verify-admission-prefix`.

| Store | Casts and head reads | Service time, first four casts | Service time, last four casts | Share of service time in those three commands |
| --- | ---: | ---: | ---: | ---: |
| [SQLite](poll-48777621591/sqlite.json) | 27.507 s | 11.085 s | 16.293 s | 88.5% |
| [PostgreSQL 18.7](poll-48777621591/postgres.json) | 28.370 s | 11.529 s | 16.651 s | 86.8% |

Together the three commands took 5.232 s longer on SQLite and 5.183 s
longer on PostgreSQL in the second half, accounting for nearly all the
growth. Neither poll saw CPU throttling during admission. This run predates
separate supervisor peak readings. The verifier binary differed from the
earlier eight-voter run, so elapsed times alone cannot isolate the effect
of clock report reuse.

### Sixteen sequential voters under Linux limits

The [16-voter run](https://github.com/SafeVote/safevote/actions/runs/48775275557/job/149949448436)
at `eba5e5a` used the same native verifier and Node version as the
eight-voter run. Both stores verified every receipt and the final order.
The record grew from 172,819 to 305,060 bytes. These runs predate reuse of
the [confirmed clock report](../spec/submission-wire.md#reuse-a-confirmation-report).

| Store | Casts and head reads | First eight casts, p50 | Last eight casts, p50 | Poll peak, bytes | CPU periods throttled during admission |
| --- | ---: | ---: | ---: | ---: | ---: |
| [SQLite](poll-48775275557/sqlite.json) | 84.319 s | 3.649 s | 6.467 s | 293,806,080 | 0 of 843 |
| [PostgreSQL 18.7](poll-48775275557/postgres.json) | 85.013 s | 3.739 s | 6.547 s | 284,291,072 | 0 of 850 |

The median rose by about 2.8 seconds in each second half without CPU
throttling during admission. Replay cost and storage cost need separate
measurements. The [stage profile](#where-admission-time-goes) separates
time spent on verifier calls from the other service work.

### Sixteen-voter admission profile under Linux limits

The [profile run on 11 December 2026 UTC](https://github.com/SafeVote/safevote/actions/runs/48780473539/job/149967274621)
at `06e9be4` verified all 16 receipts and the final order on each store.
This run predates [reuse of the exact committed append](#reuse-the-exact-committed-append).
Each timed cast made two proposals, one recording check and one retained
prefix check, with no separate `verify-window` call. The final column
shows the combined time for all 16 `verify-admission-prefix` calls and
their share of service time.

| Store | Casts and head reads | Service time, first eight | Service time, last eight | Retained prefix checks |
| --- | ---: | ---: | ---: | ---: |
| [SQLite](poll-48780473539/sqlite.json) | 62.394 s | 22.837 s | 39.334 s | 18.158 s (29.2%) |
| [PostgreSQL 18.7](poll-48780473539/postgres.json) | 67.995 s | 25.281 s | 42.392 s | 19.110 s (28.2%) |

Neither poll saw CPU throttling during the timed admissions or reached
its memory or task limit during the run. Between readings before and after
the separate 16 MiB upload probe, the Node supervisor’s peak RSS rose by
120.7 MiB on SQLite and 109.1 MiB on PostgreSQL. These changes in the
supervisor’s high-water mark cannot tell us how much memory the entire
poll used or how much remained allocated after recovery.

### Sixteen voters after append reuse under Linux limits

The [repeat on 11 December 2026 UTC](https://github.com/SafeVote/safevote/actions/runs/48784232226/job/149980296946)
at `31130fb` used the same workload, Node version and native verifier as
[the earlier profile](#sixteen-voter-admission-profile-under-linux-limits)
at `06e9be4`. Both stores verified all 16 receipts and the final order.
In each eight-cast half, separate `verify-admission-prefix` calls fell
from eight to zero. Both runs made 16 proposals and eight recording checks
per half, with no separate clock check.

| Store | Casts and head reads, before → after | Service time, before → after | Prefix checks, before → after |
| --- | ---: | ---: | ---: |
| [SQLite](poll-48784232226/sqlite.json) | 62.394 → 51.420 s | 62.171 → 51.163 s | 18.158 → 0 s |
| [PostgreSQL 18.7](poll-48784232226/postgres.json) | 67.995 → 52.233 s | 67.673 → 51.937 s | 19.110 → 0 s |

Prefix checks are part of service time. All remaining stages together
took 7.150 s longer on SQLite and 3.374 s longer on PostgreSQL. Proposals
and recording checks alone accounted for 88.2% and 87.0% of the later
service time. The call counts show which work disappeared. One trial
per revision on separate runners cannot isolate its effect on elapsed time.

The later run recorded no CPU throttling during admission (0 of 514
periods on SQLite, 0 of 522 on PostgreSQL). Poll-group lifetime peaks
were 299,409,408 and 275,628,032 bytes respectively, with no memory or
task limit events. Across the separate single-upload probe, the Node
supervisor’s RSS high-water mark rose by 122.1 and 115.2 MiB. These
readings overlap the poll-group peaks and cannot be added to them.

### Eight voters competing under Linux limits

In the [three-lane run](https://github.com/SafeVote/safevote/actions/runs/48775375876/job/149949792645)
at `6d4e348`, each store accepted all eight ballots in 21 attempts.
Each of the 13 conflicts was a pending reservation. Every winning receipt
verified before the next round. The signed history grew from 155,267 to
221,388 bytes in the observed order. The host and verifier version matched
the eight-voter sequential run above.

| Store | Elapsed | Receipt checks within elapsed | Median winning cast | CPU periods throttled during admission | Poll peak, bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| [SQLite](poll-48775375876/sqlite.json) | 62.957 s | 28.746 s | 4.271 s | 66 of 362 | 270,749,696 |
| [PostgreSQL 18.7](poll-48775375876/postgres.json) | 63.861 s | 29.049 s | 4.296 s | 72 of 365 | 266,305,536 |

Peak memory covers the full poll lifetime. No poll reached its memory
or task limit. The receipt checks ran outside the poll's resource group.
They account for about 45% of elapsed time in this workload, which waits
for each winner before continuing. The sequential workload times its
receipt checks separately.

### Sixteen voters competing under Linux limits

In the [three-lane run](https://github.com/SafeVote/safevote/actions/runs/48780001539/job/149965648100)
at `9110052`, both stores accepted 16 ballots in 45 attempts. All 29
conflicts per store were pending reservations. Each receipt verified
before the next round, and the final tracker order matched the winners.
The history grew from 172,819 to 305,060 bytes.

| Store | Elapsed | Receipt checks within elapsed | Median winning cast | CPU periods throttled during admission | Poll peak, bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| [SQLite](poll-48780001539/sqlite.json) | 122.594 s | 65.600 s | 3.517 s | 136 of 600 | 283,066,368 |
| [PostgreSQL 18.7](poll-48780001539/postgres.json) | 124.170 s | 65.423 s | 3.568 s | 140 of 625 | 275,775,488 |

Waiting for receipt checks outside the poll group accounted for 53.5%
of elapsed time on SQLite and 52.7% on PostgreSQL. Neither poll hit its
memory or task limit. The sequential run checks receipts outside the timer,
so the elapsed difference cannot measure the cost of contention alone.

## Fixed-rate arrivals

To offer work independently of replies, append `--rate` and the total
requests per second (1–100). The first argument now caps in-flight requests
(1–16). The second still counts triples (1–100). For example, offer 64
requests of each kind over eight seconds, with at most ten outstanding.

```sh
node tests/measure-poll.ts 10 64 --rate 24
sh deploy/test-postgres.sh deploy/postgres/measure-poll.ts 10 64 --rate 24
```

The driver schedules evenly spaced slots against one monotonic clock.
A slot that expires before dispatch (`skippedLate`) or finds the client
at its limit (`skippedFull`) goes unsent. There is no backlog or catch-up
burst. Each dispatched request gets one attempt. The driver drains replies
before the separate upload and recovery tests.

Read `mixed.arrivals` using these two checks.

- `offered = skippedLate + skippedFull + sent`.
- `sent = completed + busy503`. Completed work includes exact HTTP 200
  replies and expected 422 refusals. Busy replies must have the exact 503
  response and one-second retry hint. Unexpected outcomes fail the run.

`completedInWindow` excludes work finished during the drain.
`mixed.requestsPerSecond` divides completed work by the full elapsed time,
including the drain. Per-kind latency starts at dispatch. A kind with no
completed work has null percentiles.

### Desktop trials on 11 December 2026

Both commands used the Mac and toolchain described below, a checkout
based on `9dcbbaa52b4618ddb79824ae15cc926a5c0935150a54e556377d70c2000da36c`,
and native CLI SHA-256
`77a3fb043c06ec87f78961ecc94e3f09c18537def5460107736e70b1cd7d49ee`.
Each sent all 192 offered requests and peaked at nine in flight. The longest
dispatch lag was 4.20 ms on SQLite and 9.79 ms on PostgreSQL.

| Primary | Completed in 8 s | Completed after drain, total | Busy 503 | Drain ms | Retry / altered / head completed |
| --- | ---: | ---: | ---: | ---: | ---: |
| SQLite | 183 | 189 | 3 | 377 | 63 / 64 / 62 |
| PostgreSQL 17.12 | 141 | 148 | 44 | 450 | 58 / 45 / 45 |

With a lower client limit (`node tests/measure-poll.ts 1 8 --rate 100`),
the driver offered 24 requests, sent one and skipped 23 at the cap.
The one reply completed during the drain. No HTTP 503 occurred.

In the 24/s trials, sampled poll RSS peaked at 783,204,352 bytes with SQLite
and 848,150,528 with PostgreSQL. The PostgreSQL trial’s combined peak including
the database was 971,964,416 bytes. After the eight separate upload
disconnects, exact retry and head read took 436 ms and 448 ms respectively.
Both trials retained one witnessed ballot. These short runs used fresh
elections at different times on a shared desktop.

## SQLite sample on 11 December 2026

Apple M5 Max, 18 logical CPUs, 128 GiB RAM, macOS 27.2.1 arm64, Node
24.24.0 and Lean 4.36.0. The checkout was based on
`66330b51b7bacb7646e095d11fb84167c9dd587e33af5a3220fa114242712097`.
The native executable had SHA-256
`8557dfa9fcba2936a3a809db04b5ecde5d137cfdcd692a9d3eb79e1cee87c0c2`.
Other tests were running on the same host.

The first two casts returned 200 in 2,696 ms and 409 (`recording-pending`)
in 393 ms. The signed history grew from 144,378 to 152,643 bytes. Four
clients then completed **192 requests in 21.805 seconds** (8.81 requests/s).
Latency spans a fresh loopback connection through the last response byte.
Percentiles use nearest rank.

| Mixed batch | Completed | p50 ms | p95 ms | Max ms |
| --- | ---: | ---: | ---: | ---: |
| Exact retry, 200 | 64 | 864.77 | 1,044.23 | 1,129.08 |
| Altered contest part, 422 | 64 | 468.21 | 573.13 | 710.80 |
| Head read, 200 | 64 | 6.05 | 17.18 | 36.12 |

With 22,369,891 body bytes reserved, the chunked cast got 503 in 9.75 ms
and a head read took 2.43 ms. Sending the large body through refusal took
206 ms. At the eight-request limit the cast and read got 503 in 1.73 and
1.37 ms. After disconnect, the first retry took 709 ms and the following
read took 3 ms. Neither encountered another busy reply.

Across 271 snapshots, summed resident memory rose from 438,403,072 bytes
at idle (four processes) to a sampled peak of 607,469,568 bytes during the
mixed batch (eight processes). CPU time for the poll tree was 82.13 seconds.

## PostgreSQL sample on 11 December 2026

PostgreSQL 17.12 ran on the same desktop with the same Node version, CLI
and Wasm modules. The checkout was based on
`c85ba22cd44404f2bb84a9e64c7a21007b1c76f5bfc8faab1a5f651dc4f6af82`.
These shared-host samples used fresh elections at different times. Their
timings cannot isolate the cost of changing databases.

The concurrent casts returned 200 in 2,884 ms and 409
(`recording-pending`) in 371 ms. The history grew from 144,378 to 152,643
bytes. Four clients completed **192 requests in 31.684 seconds** (6.06 requests/s).

| Mixed batch | Completed | p50 ms | p95 ms | Max ms |
| --- | ---: | ---: | ---: | ---: |
| Exact retry, 200 | 64 | 1,180.02 | 1,756.92 | 1,841.59 |
| Altered contest part, 422 | 64 | 559.68 | 911.77 | 1,155.45 |
| Head read, 200 | 64 | 31.59 | 223.38 | 334.68 |

With the same large upload reserved, the chunked cast got 503 in 21 ms
and the head read succeeded in 9 ms. At eight active uploads both probes
got 503. After disconnect, retry and read succeeded in 775 ms together,
without another busy reply. The read-only database check passed.

Across 375 snapshots, peak RSS was 664,240,128 bytes for the poll tree
and 231,161,856 bytes for PostgreSQL. The highest simultaneous sum was
895,401,984 bytes. The poll tree used 83.29 CPU seconds, excluding the
database server.

## Resource boundaries

To catch brief memory spikes in the Node supervisor, prefix either driver
command with `SV_LOAD_MEMORY=1`. For example, run
`SV_LOAD_MEMORY=1 node tests/measure-poll.ts --new 4`. The optional
`supervisorMaxRssBytes` fields report the OS peak resident set since
process start, converted from Node’s KiB readings. The driver reads it
at readiness, before and after the timed batch, before and after the
upload probe, and after recovery. The reads run outside the HTTP
and batch timers. A flat reading means an earlier peak still stands. The
counter cannot show how much memory was released. It includes setup and
excludes device processes, native verifiers and PostgreSQL.
Keep it separate from the tree samples and Linux cgroup counters.

On 11 December 2026, `SV_LOAD_MEMORY=1 node tests/measure-poll.ts --new 2 --profile`
verified both SQLite receipts on macOS arm64 with Node 24.24.0 and the
[same native verifier](#where-admission-time-goes) as the clock reuse run.
The supervisor peak rose from 130,351,104 bytes before the 16 MiB upload
probe to 356,040,704 bytes afterward. That 215 MiB increase in the high-water
mark prompted the reader changes below. It cannot identify which
allocations were live together or retained after recovery.

In three further runs per variant at `92d30b9`, the [reader](../../remote/format2/routes.ts)
checked the canonical base64 text of the decoded submission either all at
once or in blocks of at most 64 KiB. Each run verified both receipts and
passed refusal and recovery. The figures below isolate that reader change,
before the separate CLI framing change.

| Re-encoding | Increase in supervisor peak during upload, MiB | Median increase | Median refusal time |
| --- | --- | ---: | ---: |
| Entire string | 214.34, 215.41, 215.39 | 215.39 MiB | 102.07 ms |
| Blocks | 146.58, 196.03, 147.86 | 147.86 MiB | 113.35 ms |

The reader now checks blocks on three-byte boundaries after checking the
total encoded length. Only the last block can include padding. Comparing
every block preserves exact spelling. Peak readings depend on when the
runtime releases memory. The [Linux upload trials](#upload-reader-comparison-under-linux-limits)
measure the whole request path with two concurrent uploads. They do not
isolate the base64 check or establish how much memory to provision.

The [CLI adapter](../../remote/format2/recording.ts) now writes the length
headers and fields into a single request snapshot. For example, confirming
a recording previously made full intermediate copies of both the prior
history and the ballot before joining them with the witness note. The
adapter still snapshots all inputs before the caller can reuse them.
[Prefix](../../tests/test_admission_prefix.ts) and [reissue](../../tests/test_reissue.ts)
tests overwrite the caller’s buffers immediately and check the signed result.

The driver takes a process table snapshot with `ps`, follows parent IDs
from the supervisor and waits 40 ms between samples. This includes the
three remaining device children and live native verifiers. Sampling can miss brief peaks and RSS can count shared pages
more than once, particularly PostgreSQL shared buffers. The database
tree starts at the disposable cluster’s postmaster. The combined peak uses
the largest sum in a single snapshot. Memory sampling starts after ballot
preparation.

CPU time sums user and system time from `time -p` for the poll process tree’s
full lifetime, including election setup, ballot preparation and shutdown.
The PostgreSQL server, database provisioning, load generator, independent
checks and sampler run outside that tree.

Use these runs to study the [voter admission path](../server-arithmetic.md#resource-and-release-checks).
The measurement excludes organizer login, static web assets, browser traffic,
closing and counting, and deployment quotas. The mixed and fixed-rate workloads reuse one accepted ballot.
The distinct-ballot run serializes requests on the latest head. Repeat under deployment limits with larger
valid histories, many distinct voters and disconnects during committed
work before sizing a service.

## Admission at the 256-row limit

A witnessed opening uses six ceremony rows and one lock. Each trial fills the
remaining 249 rows in one signed, two-option contest. The final request uses
the same guarded SQLite or PostgreSQL recorder, independent checkpoint signer
and retained archive as the hosted poll.

| Case | Ballots cast by one voter | Revotes | Credential rotations | Closing-time extensions |
| --- | ---: | ---: | ---: | ---: |
| Last ballot counts | 249 | 248 | 0 | 0 |
| Last ballot counts, extended voting hours | 248 | 247 | 0 | 1 |
| Reissue before each replacement | 125 | 124 | 124 | 0 |

The fixture supplies a signed open history at row 255. For extended hours the
recorder starts at row 254, installs the co-signed change as row 255 and obtains
separate activation before admitting the ballot. After row 256 the driver
checks the voter’s exact receipt on retry, the verifier’s refusal of a divergent
signed history, the capacity refusal on another eligible submission,
and the final bytes reconstructed by the stopped archive. The signer call count
must match the successful admissions. The 256-row limit applies to open
histories. Closing and tallying require their own rows. The standalone rules
format accepts up to 64 definition amendments. The hosted schedule currently
supports one closing-time extension.

To check the signed input separately, run
`node tests/check-index-trial.ts last-counts`, `extended` or `reissue`
after `make build`. The native checker verifies the final revision and both
sides of a signed fork before exercising the refusal at row 257.

Dispatch [Admission history limits](../../.github/workflows/index-history.yml)
to measure the six combinations in parallel. Each Linux runner records the
build revision, verifier digest, packet sizes, service process-tree RSS and
elapsed time for the last cast, its retry and the overflow refusal. PostgreSQL
gets its own process-tree measurement. The combined peak uses both readings
from one process table snapshot. Sampling begins after fixture generation and
guarded-store initialization and continues through stopped archive replay.
The 150 ms sampling interval can miss short peaks. The cgroup counters include
a separate lifetime memory peak covering setup. Fixture preparation and that
lifetime peak use the same two-CPU, 2 GiB poll limits as the other load trials.
Each job retains its JSON report after all assertions pass.

### Measured Linux results

All six jobs in the [Linux run](https://github.com/SafeVote/safevote/actions/runs/48882409555)
passed on commit `fd039707` using the same native verifier digest and Node
24.24.0. Each store link opens the original JSON report for that case.
The memory columns use MiB and the request columns use seconds.

| Store | Case | Service RSS | Database RSS | Combined RSS | Poll cgroup peak | Final cast | Exact retry | Overflow refusal |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [SQLite](index-history-fd039707/sqlite-last-counts.json) | Last ballot counts | 368.6 | — | 368.6 | 209.2 | 13.6 | 12.7 | 12.8 |
| [PostgreSQL](index-history-fd039707/postgres-last-counts.json) | Last ballot counts | 367.8 | 138.5 | 495.7 | 208.3 | 13.9 | 12.8 | 12.9 |
| [SQLite](index-history-fd039707/sqlite-extended.json) | Extended hours | 424.7 | — | 424.7 | 263.6 | 26.2 | 25.6 | 8.8 |
| [PostgreSQL](index-history-fd039707/postgres-extended.json) | Extended hours | 408.0 | 172.4 | 554.6 | 239.4 | 28.5 | 27.4 | 9.3 |
| [SQLite](index-history-fd039707/sqlite-reissue.json) | Reissue before each replacement | 348.4 | — | 348.4 | 204.3 | 7.5 | 6.8 | 6.8 |
| [PostgreSQL](index-history-fd039707/postgres-reissue.json) | Reissue before each replacement | 368.4 | 140.8 | 509.1 | 204.7 | 9.2 | 8.2 | 8.4 |

The signed extension took 133.4 seconds to install and activate on SQLite and
145.3 seconds on PostgreSQL. It produced the largest service RSS on both
stores. The six runs recorded zero memory-limit events, OOM kills and task-limit
events. Process-tree RSS can count shared pages more than once. The poll cgroup
accounts its own pages and excludes the PostgreSQL server.

These are last-append measurements after an authenticated long prefix. Measuring
the complete sequence of earlier appends, disk use across that sequence, or
a history of uninterrupted credential changes would require a different
workload. The current admission limits stay in place.
