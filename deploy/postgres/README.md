# PostgreSQL for a Format 2 test poll

To run a poll locally, follow the [organizer guide](../../docs/organizer.md#run-the-poll-with-postgresql). To exercise the storage layer, follow the [PostgreSQL prerequisites](../../docs/development.md#check-the-postgresql-path) and run `make hosted-format2-test`. The tests create disposable, socket-only clusters.

## Install a fresh test database

Each election stores its custody mode. The ordinary poll uses `ordinary`. The [guarded tests](test-custody-restart.ts) pin a separate journal identifier at creation and require it on reopen. The previous schema remains available for offline inspection. Writable access requires a fresh installation. The [guarded freeze rehearsal](#freeze-a-guarded-election) stops intake at a verified head. Writer transfer and finalization remain disabled for guarded elections.

The [owner setup](provision-poll.ts) installs [002_format2.sql](002_format2.sql) and the writer grants together in an empty database. This is a fresh installation script. There is no in-place upgrade from the earlier schema. Preserve any existing database and its independent evidence before setting up another rehearsal. The older `001_intake.sql` belongs to the separate Format 1 storage tests.

The [poll connection](poll-store.ts) checks each writer login and its [grants](poll-config.ts). Use one pool per login. Row security scopes reads to the authenticated login. Writers can read five tables and execute exactly eight functions in `sv_format2`, without permission to grant them to anyone else. These are `provision`, `lock_election`, `observe_window`, `reserve`, `complete`, `freeze`, `freeze_guarded` and `save`. They cannot update the tables directly or replace the clock. Keep owner credentials out of the poll process.

Use [`openPostgresRecordingStore`](format2.ts) with independent definition and election pins. Supply the opening history only for first creation. Lean authenticates the schedule from that history. Reopening rechecks the signed opening and the current head. The adapter compares the stored interval with the authenticated one under the election lock. Direct SQL provisioning accepts supplied fields and cannot authenticate a signed definition on its own.

## What the clock protects

The election row stores `opens`, `closes` and `high` in whole Unix seconds. The [manual test profile](../../docs/spec/04-definition-policy.md#test-poll-schedules) signs `[10,20)` and stores two null endpoints with `high = 0`. Every manual amendment must keep that interval. Scheduled polls require an unamended definition. A key replacement leaves the definition intact.

For a new ballot or key replacement, PostgreSQL samples `clock_timestamp()` after acquiring the election lock at dispatch and again at reservation. The write functions enforce the cutoff even for direct calls. The adapter checks the same observation and decision with [Lean](../../SafeVote/Format2/AdmissionWindow.lean) before committing. A scheduled refusal returns normally within the transaction so the coordinator can commit the highest observed second before reporting the error.

| Operation | Time and storage checks |
| --- | --- |
| New reservation | The current second must be within `[opens,closes)` and at least `high`. The head must match, with no pending slot or freeze. Stale and competing new requests still advance `high` when they observe a later time. |
| Exact retry | A pending slot can finish with its original bytes after cutoff. A completed request replays its original witnessed result. Neither needs a new clock reading. Guarded elections stop all intake retries once the journal records freeze intent. |
| First freeze | The current reading must reach `closes`, the head must match and the pending slot must be empty. A previous reading at closing is insufficient if the clock has since moved back. An exact retry after guarded freeze intent uses the committed cutoff. |

The database owner and clock source are trusted. Neither the signed schedule nor a successful replay establishes clock accuracy. The [clock test](test-window.ts) uses an owner-controlled clock in a disposable cluster to exercise a blocked writer, backward time, rejected writes and handoff.

## Supervised clock checks

Use [`withRetention`](../../remote/format2/retained-store.ts) with the original [`prefix.sqlite`](../../remote/format2/prefix.ts) for every supervised operation. In a scheduled poll the adapter locks the election row, then checks that the retained `high` for the same two pins equals PostgreSQL’s value. Reads and exact retries also check equality without sampling the clock. Raw SQL and the ordinary unwrapped recording store do not maintain the retained clock. A guarded scheduled store requires the clock copy even for reads.

If `high` advances, the adapter commits that change to SQLite before committing PostgreSQL, including when the request was refused. A failed retention write aborts the PostgreSQL transaction. If PostgreSQL rolls back after the SQLite commit, the next supervised operation stops on the mismatch. Keep both copies and pause signing. Never reset a value or recreate the file from the current history to make the check pass.

## Freeze a guarded election

The [disposable test](test-guarded-freeze.ts) shows the caller sequence. The organizer still runs ordinary polls. For a guarded rehearsal, pass `{ writer, authority }` as the fourth argument to `openPostgresRecordingStore`. Use the authenticated PostgreSQL login as `writer` and a separate [custody journal](../../remote/format2/sqlite-custody.ts) as `authority`. Create that journal once with the verified opening head and no pending work. On restart, reopen the journal without a seed and pass `undefined` for the third argument, the opening history. A new journal with identical entries has a different identifier.

Call `withRetention(primary, pins, prefix).freeze(head)` with the original retained prefix and the exact size and root you checked. The raw store refuses guarded freeze even with a clock callback.

1. Finish any pending reservation with its original bytes. A scheduled freeze attempt records the clock even when pending work blocks it. Once drained, check the new head and retry at or after the cutoff.
2. The [coordinator](../../remote/format2/custody-dispatch.ts) verifies the history, compares both clocks and the retained head, and records freeze intent in the journal. From then on, even an exact ballot retry gets `recording-frozen`.
3. PostgreSQL commits the freeze marker. The coordinator then freezes the retained prefix and acknowledges the freeze in the journal. Only that acknowledgement completes the request.

After an interruption, retry `freeze` at the same head. A read can show a frozen primary before acknowledgement and leaves an incomplete freeze untouched. If a retained marker has no matching primary marker, a clock disagrees or the writer was fenced, stop and preserve all three stores. Never reconstruct a marker by hand.

**What SQL alone can do.** `observe_window` samples the clock without freezing. `freeze_guarded` checks the login’s election, journal identifier, committed cutoff, head and empty slot. The identifier is public. A writer with direct SQL access can set a primary marker without proving independent intent or retention. Keep the writer connection under the supervisor’s control. The ordinary `freeze` and close-journal `save` functions refuse guarded elections.

## Transfer and recovery

A [writer handoff](../../docs/hosting.md#format-2-writer-handoff) moves one ordinary election between logins on the same primary. [`transferWriter`](transfer.ts) checks the signed interval, exact retained history and freeze status under the source lock. For a scheduled election it also requires an exact match between the retained and primary `high` values, then copies `high` unchanged. The old election row remains reserved. The former login cannot complete a pending slot after the transfer.

A refused request can advance `high` without changing the witnessed history. The [clock test](test-window.ts) shows that a fresh retention file with identical signed bytes but an older clock cannot authorize a transfer. There is no automatic repair. The retained file cannot reconstruct a pending reservation or the close journal, and losing or rolling back both copies together defeats this check. Follow the [primary-loss limits](../../docs/hosting.md#losing-the-primary-database) before attempting recovery.
