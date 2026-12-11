# Load and recovery on the supervised voter service

With both SQLite and PostgreSQL, the voter service recovered after eight
stalled uploads disconnected. An exact retry returned the original signed
history without a new signature. Each desktop run measured one new ballot
and repeated requests against a small record.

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
a fresh read-only session checks for a guarded election, two histories
and one witnessed ballot slot. The custody journals remain in SQLite.

The [driver](../../tests/measure-poll.ts) accepts a client count (1–8)
and the number of requests of each kind (1–100). Defaults are 4 and 8.
Each client needs at least one request. The driver accepts no external
address or voter data. It prints aggregate JSON and removes its private
temporary databases on shutdown.

The [service process](../../tests/measure-poll-service.ts) creates a fresh
three-registration test election. Two separate voter devices sign ballots
prepared by Lean/Wasm. The driver uses the normal loopback
[voter listener](../../remote/format2/voter-server.ts) and the
[supervised recorder](../../scripts/dev/poll-recording.ts) with its
retained history, reservation journal, admission signer and native Lean checks.

1. Check both candidates against the opening, then submit them concurrently.
   Require one accepted append and one pending or stale-head conflict. Check
   the signed reply against the saved packet using the holder’s Wasm verifier.
2. Keep the clients busy with alternating exact retries, altered submissions
   and head reads. Each client starts another request when its reply completes.
   The altered candidate changes one bit in the other ballot’s contest part.
   Native Lean must return `ballot.part` against the new history and HTTP must
   return 422. Successful replies must match the original bytes.
3. Reserve a 16 MiB decoded submission and try a second, chunked cast. The
   listener charges the chunked upload at its maximum. Together they exceed
   the 32 MiB budget. Require HTTP 503 with `Retry-After: 1` while a head read
   succeeds. Complete the first upload with synthetic zero bytes and require 422.
4. Hold eight small uploads open. Require the same 503 refusal for a cast
   and a head read. Disconnect all eight, retry the exact accepted packet,
   and read the current history. Allow up to three one-second waits for busy
   replies. Check that the entire run used one intake and one witness signature
   for admission.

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

The driver takes a process table snapshot with `ps`, follows parent IDs
from the supervisor and waits 40 ms between samples. This includes the three remaining device children and live native
verifiers. Sampling can miss brief peaks and RSS can count shared pages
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
closing and counting, and deployment quotas. A short batch paced
by replies cannot establish sustained new-ballot throughput. Repeat under
deployment limits with larger valid histories, independent arrivals and
disconnects during committed work before sizing a service.
