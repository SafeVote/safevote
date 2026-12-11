# Checking the same history in parallel

On a shared Apple M5 Max, the recorder and signer finished eight
sequential ballots sooner in each of four paired trials when their
separate Lean processes checked the prior history at the same time.
All 64 receipts verified and all eight final histories had the expected
tracker order. The independent signer still needed the committed
reservation before receiving the ballot.

| Pair, in execution order | Median cast, ms | Eight casts and head reads, s | Poll CPU, s |
| --- | ---: | ---: | ---: |
| SQLite 1 · [serial](sqlite-independent.json) | 877 | 7.60 | 16.65 |
| SQLite 1 · [parallel](sqlite-overlap.json) | 721 | 6.35 | 19.29 |
| PostgreSQL 1 · [parallel](postgres-overlap.json) | 826 | 7.66 | 21.80 |
| PostgreSQL 1 · [serial](postgres-independent.json) | 1,049 | 8.60 | 19.04 |
| SQLite 2 · [parallel](sqlite-overlap-2.json) | 803 | 6.58 | 20.33 |
| SQLite 2 · [serial](sqlite-independent-2.json) | 1,043 | 8.88 | 18.93 |
| PostgreSQL 2 · [serial](postgres-independent-2.json) | 900 | 7.73 | 16.76 |
| PostgreSQL 2 · [parallel](postgres-overlap-2.json) | 618 | 5.09 | 16.34 |

The speedup came with higher lifetime poll CPU in three pairs. The
slowest cast in PostgreSQL pair 1 rose from 1.28 to 1.40 seconds.
The difference in sampled peak memory during the batch stayed within
2.8 MiB in each pair. Sampling can miss peaks. Poll CPU covers setup
and additional probes. CPU and memory exclude the database server
and load driver. Receipt checks run after the batch timer.

## What ran

The [manifest](manifest.json) records commands, file hashes, order and
host details for 11 December 2026. Each trial used a new election and
eight newly generated ballots. Both arms used the same Lean executable
and transport. The serial arm started the signer’s full proposal check
after reservation. The parallel arm started checking the prior history
alongside the recorder. Neither arm shared a verification result.

These measurements used a working tree based on `c3672038` with the
[proposal command](https://github.com/SafeVote/safevote/commit/0cfb18c25ca802d4e7b62621cdc064bc659d6441785cb76f0c72ba9111b789f1) and
an early version of the [service change](https://github.com/SafeVote/safevote/commit/74ae1a0eb59ed9bfd3113975c8a4fc6fcedaf651ba53f540b03b859518213180).
The final service also checks that the independent process is live
immediately before reservation and dispatch. The manifest identifies
the measured patch by digest. The checkout contains the final implementation.

The shared host had no CPU quota. These small samples describe sequential
casts. Use the [fixed arrival workload](../poll-load.md#independent-arrivals-on-a-growing-history)
to assess contention, retries and throughput on a limited host.
