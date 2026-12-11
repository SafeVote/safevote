# Load and recovery on the supervised voter service

After eight stalled uploads disconnected, the voter service returned the
original signed history and confirmed the current head in 713 ms. The
exact retry required no new signature. This desktop run measured one
new ballot and repeated requests against a small record.

## Reproduce the run

Use the repository’s Node and Lean versions, with `/bin/ps` and
`/usr/bin/time -p` on macOS or Linux. From the repository root, build
once and leave the executable and Wasm modules unchanged during the run.

```sh
make poll-cli wasm
node tests/measure-poll.ts 4 64
```

The [driver](../../tests/measure-poll.ts) accepts a client count (1–8)
and the number of requests of each kind (1–100). Defaults are 4 and 8.
Each client needs at least one request. The driver accepts no external
address or voter data. It prints aggregate JSON and removes its private
temporary databases on shutdown.

The [service process](../../tests/measure-poll-service.ts) creates a fresh
three-registration test election. Two separate voter devices sign ballots
prepared by Lean/Wasm. The driver uses the normal loopback
[voter listener](../../remote/format2/voter-server.ts) and the
[supervised SQLite recorder](../../scripts/dev/poll-recording.ts) with its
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

## Desktop sample on 11 December 2026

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

## Resource boundaries

Across 271 snapshots, summed resident memory rose from 438,403,072 bytes
at idle (four processes) to a sampled peak of 607,469,568 bytes during the
mixed batch (eight processes). The driver takes a process table snapshot
with `ps`, follows parent IDs from the supervisor and waits 40 ms between
samples. This includes the three remaining device children and live native
verifiers. Sampling can miss brief peaks and RSS can count shared pages
more than once. CPU time was 82.13 seconds of user and system time from
`time -p` for the service tree’s full lifetime, including election setup,
ballot preparation and shutdown. Memory sampling starts after preparation.
The load generator, its independent checks and sampler are outside that tree.

Use this run to compare the [voter admission path](../server-arithmetic.md#resource-and-release-checks).
The measurement excludes organizer login, static web assets, browser traffic,
closing and counting, PostgreSQL and deployment quotas. A short batch paced
by replies cannot establish sustained new-ballot throughput. Repeat under
deployment limits with larger valid histories, independent arrivals and
disconnects during committed work before sizing a service.
