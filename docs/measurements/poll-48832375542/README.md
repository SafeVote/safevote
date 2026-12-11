# Linux arrivals with signer preparation in parallel

The [11 December run](https://github.com/SafeVote/safevote/actions/runs/48832375542/job/150149937679)
at [74ae1a0e](https://github.com/SafeVote/safevote/commit/74ae1a0eb59ed9bfd3113975c8a4fc6fcedaf651ba53f540b03b859518213180)
completed **22 of 24 SQLite casts and matching head reads within 48 seconds**.
One more finished during the drain and one retried after a pending reservation.
All 24 receipts verified. Each run offered one ballot every two seconds.

| SQLite measurement | [Previous run](../poll-48824228036/sqlite.json) | [Repeat](sqlite.json) |
| --- | ---: | ---: |
| Completed within 48 seconds | 16 | 22 |
| Drain time in milliseconds | 929.74 | 17.16 |
| Sequential retries | 7 | 1 |
| Scheduled reservation duration, p95 in milliseconds | 1,717.25 | 518.67 |
| Admission CPU seconds | 57.02 | 59.02 |
| Whole poll CPU seconds | 77.66 | 79.74 |
| Whole poll peak memory in MiB | 270.6 | 299.7 |

The separately scheduled runners used different binaries. The repeat recorded
22.4 ms of CPU throttling during admission and no memory or task limit events.
These aggregate samples cannot attribute the memory increase to a particular
journal wait.

**PostgreSQL.** The cast scheduled in the last of 24 slots returned HTTP 500. The job log identifies the failing cast by its index in the [arrival schedule](https://github.com/SafeVote/safevote/blob/74ae1a0eb59ed9bfd3113975c8a4fc6fcedaf651ba53f540b03b859518213180/tests/measure-poll.ts#L204-L208). The job retained only the SQLite report. Its log does not identify the underlying PostgreSQL or service exception.

On that same source revision, two valid ballots submitted against one head reproduce the 500. A second cast can obtain the database connection after the winner commits but before its independent acknowledgement. It then sees two different heads and reports a custody mismatch. The writer now finishes the acknowledgement before checking the waiting cast. The regression observes `409 stale-head`, verifies the winner's tracker and reads back the acknowledged history. Run `./deploy/test-postgres.sh deploy/postgres/test-custody-dispatch.ts` to check both the race and the separate case where a genuinely interrupted acknowledgement must block voting. [Regression](../../../deploy/postgres/test-custody-dispatch.ts) · [Matched Linux runs](../poll-48846617756/README.md)

To check the retained artifact, run
`node tests/check-poll-load.ts sqlite 24-arrivals-2s < docs/measurements/poll-48832375542/sqlite.json`.
