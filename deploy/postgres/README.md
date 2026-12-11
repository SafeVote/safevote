# PostgreSQL for a Format 2 test poll

To run a poll locally, follow the [organizer guide](../../docs/organizer.md#run-the-poll-with-postgresql). To exercise the storage layer, follow the [PostgreSQL prerequisites](../../docs/development.md#check-the-postgresql-path) and run `make hosted-format2-test`. The tests create disposable, socket-only clusters. To rerun just the [recording store tests](test-format2.ts) after setup, use `./deploy/test-postgres.sh` from the repository root.

## Install a fresh test database

The organizer, packaged poll and Compose stack run **guarded polls**. The [supervisor](../../scripts/dev/poll-recording.ts) provisions the primary with the identifier of a separate reservation journal. It reopens the same journal after a restart, even when the latest ballot and clock have not changed. Keep the poll’s private directory with the database. A fresh journal with the same election and writer cannot replace the original.

For a live restart, preserve each [signer and checkpoint pair](../../docs/organizer.md#restart-the-voter-site-during-a-poll) under `build/reviews/<id>/private/` as the supervisor creates it. PostgreSQL holds the completed stage replies. The local files also track work that began before a reply reached PostgreSQL.

| Signing step | Signer file | Checkpoint file |
| --- | --- | --- |
| Close voting | `voting-signer.sqlite` | `voting-checkpoint.sqlite` |
| Close the canvass | `canvass-signer.sqlite` | `canvass-checkpoint.sqlite` |
| Witness both closes | `close-witness-signer.sqlite` | `close-witness-checkpoint.sqlite` |
| Witness the final count | `count-witness-signer.sqlite` | `count-witness-checkpoint.sqlite` |

The [owner setup](provision-poll.ts) installs [002_format2.sql](002_format2.sql) and the writer grants together in an empty database. This is a fresh installation script. There is no in-place upgrade from the earlier schema. Preserve any existing database and its independent evidence before setting up another rehearsal.

The [poll connection](poll-store.ts) checks each physical connection against the [writer profile](poll-config.ts). Use one pool per login and keep the owner credentials out of the poll process. The login has schema `USAGE`, `SELECT` on five tables scoped by row security and **exactly eight** function grants in `sv_format2`.

| Purpose | Functions |
| --- | --- |
| Create and lock an election, check its clock | `provision`, `lock_election`, `observe_window` |
| Reserve and complete a recording | `reserve`, `complete` |
| Freeze, bind the close ledger and save a stage | `freeze_guarded`, `bind_guarded`, `save_guarded` |

The writer cannot grant these privileges, edit tables directly or replace the clock. The [provisioning test](test-provision-poll.ts) checks that SQL provisioning under these grants requires a custody identifier. Omitting it or asking for `ordinary` fails. Adding ordinary `freeze` or `save` also fails the supervisor’s login check. The broader ten-function profile is for lower-level tests that exercise both modes. The [adapter](format2.ts) also checks the guarded binding columns, write privileges and private stage helpers. An older schema with similar grants may lack the seven-stage journal.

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

The organizer handles the [freeze sequence](test-guarded-freeze.ts) for you. To exercise the same path directly, pass `{ writer, authority }` as the fourth argument to `openPostgresRecordingStore`. Use the authenticated PostgreSQL login as `writer` and a separate [custody journal](../../remote/format2/sqlite-custody.ts) as `authority`. Create that journal once with the verified opening head and no pending work. On restart, reopen the journal without a seed and pass `undefined` for the third argument, the opening history. A new journal with identical entries has a different identifier.

Call `withRetention(primary, pins, prefix).freeze(head)` with the original retained prefix and the exact size and root you checked. The raw store refuses guarded freeze even with a clock callback.

1. Finish any pending reservation with its original bytes. A scheduled freeze attempt records the clock even when pending work blocks it. Once drained, check the new head and retry at or after the cutoff.
2. The [coordinator](../../remote/format2/custody-dispatch.ts) verifies the history, compares both clocks and the retained head, and records freeze intent in the journal. From then on, even an exact ballot retry gets `recording-frozen`.
3. PostgreSQL commits the freeze marker. The coordinator then freezes the retained prefix and acknowledges the freeze in the journal. Only that acknowledgement completes the request.

After an interruption, retry `freeze` at the same head. A read can show a frozen primary before acknowledgement and leaves an incomplete freeze untouched. If a retained marker has no matching primary marker, a clock disagrees or the writer was fenced, stop and preserve all three stores. Never reconstruct a marker by hand.

**What SQL alone can do.** `observe_window` samples the clock without freezing. `freeze_guarded` checks the login’s election, journal identifier, committed cutoff, head and empty slot. The identifier is public. A writer with direct SQL access can set a primary marker without proving independent intent or retention. Keep the writer connection under the supervisor’s control. The ordinary `freeze` and close-journal `save` functions refuse guarded elections.

## Prepare a guarded canvass

After the guarded freeze is acknowledged, keep the original reservation authority and frozen prefix. The interactive poll keeps its original writer. A [separate handoff test](#transfer-and-recovery) uses a dedicated count signer. The [PostgreSQL rehearsal](test-recorder-close.ts) uses a separate [close ledger](../../remote/format2/sqlite-close-custody.ts). Create it once against that authority. On restart, reopen the original files. Keep the supervisor in sole control of the writer and all three independent records.

1. Call `bindClose(head, ledger)` on the retained store. The authority records the ledger identifier and SHA-256 of the exact frozen history first. PostgreSQL binds both to the frozen row. A fresh transaction checks the committed binding before the authority acknowledges it. If interrupted, repeat the same call with the same ledger. SQL accepts an identical binding only while the journal is empty.
2. Call `prepareCanvass(head, ledger, mode, voting)`. The [coordinator](../../remote/format2/recorder-close.ts) checks the retained bytes and, for scheduled polls, the retained cutoff clock. For each stage, the independent ledger records intent and the verified response before PostgreSQL stores the pair. A separate read of the committed pair precedes acknowledgement. A retry reuses a retained winner.
3. Call `prepareClosed(head, ledger, mode, { voting, canvass, witness })` to continue through the canvass and close-witness stages. It returns the Lean-checked closed record after both stores acknowledge the final note. You can skip step 2 when the unsigned statement is not needed separately.
4. Stop if an acknowledged binding or response is missing, a copy disagrees or the writer is fenced. Preserve the evidence. Replacing a ledger or reconstructing a row by hand loses the continuity check.

The SQL functions check the login, identifiers, frozen history, cutoff, stage order and byte limits. A direct writer can still insert plausible but unauthorized bytes or bind the wrong ledger. Only the supervised path compares independent evidence and checks the signed close. The [PostgreSQL test](test-guarded-canvass.ts) exercises concurrent replies and recovery after an interrupted witness write.

## Prepare a guarded tally

After `bindClose`, call `prepareTally(head, ledger, guardians, ops)` on the retained store. It can run the close stages itself or reuse the witnessed close. Supply the same guardian mode throughout. Pass the guardian callback for external responses or the literal `"rehearsal"` for the deterministic test path. The [operator callbacks](../../remote/format2/operator.ts) provide voting, canvass, count and witness signatures.

The [count rehearsal](../../tests/guarded-canvass.ts) continues with three journal entries. The first retains the verified guardian response. The second retains every contest’s signed count in a single batch. The third retains the witness note for that batch. Lean checks the complete count before a witness is requested. The call returns `{ closed, tally }` only after the final note has been checked and acknowledged.

**What happens after an interruption?** Retry `prepareTally` with the same head, ledger and mode. Before requesting the next count signature, the coordinator verifies the signed rows in order and saves them in the independent close ledger. On restart, Lean checks those rows against the original statements. The interactive poll’s ordinary contest-count callback may receive another request if interrupted before the ledger commit. The separate [local count signer](../../docs/spec/count-signer-fencing.md) reuses its retained signature and stops on an unresolved grant. The recorder reuses each committed row. The coordinator checks authority before and after each callback. Fencing stops the next request but cannot cancel a signature already in flight.

For the two closing rows and both checkpoint notes, the supervisor reuses verified signatures saved before the ledger commit. The [PostgreSQL interruption test](test-voting-signer.ts) interrupts all four saves in turn and finishes with every signing callback disabled. Each note keeps its original time. If the recorder stopped after saving the intake signature and before authorizing the witness, only the witness still needs to sign. If a key operation is pending with no verified result, stop and preserve the original files.

The [two-contest recovery test](test-count-recovery.ts) checks that PostgreSQL receives only one complete `counts` row. No partial signatures, extra tables or new writer grants are needed there. Use a fresh version 4 close ledger for a new rehearsal. The earlier version 3 ledger cannot record individual signatures. Preserve it for inspection. Never replace an existing poll’s ledger with an empty file.

Stop if either copy has lost acknowledged evidence. The [ordinary replay fixture](ordinary-replay-fixture.ts) stays in the test suite. The packaged command uses [guarded replay](replay.ts).

## Replay a completed supervised poll

Stop the poll cleanly and keep PostgreSQL running. Use the original writer login, socket and database (`SV_POLL_USER`, `SV_POLL_SOCKET`, `SV_POLL_DATABASE`). Replay checks the same eight-function profile, then reads a consistent, read-only snapshot. The more permissive [stopped-copy comparison](../../docs/hosting.md#compare-stopped-copies) cannot export a tally.

Use the independently saved definition pin and election code as `PIN` and `CODE`. Set `PREFIX` to the absolute path of `build/reviews/<id>/private/prefix.sqlite`. Keep the original `reservation.sqlite` and `close.sqlite` beside it. Use private, cleanly closed files without links or pending SQLite sidecars. Preserve any sidecars for investigation if shutdown was incomplete.

From the package root or a prepared checkout, write to a new private output file.

```sh
OUT=$(mktemp -d)
node deploy/postgres/replay-poll.ts "$PIN" "$CODE" "$PREFIX" > "$OUT/recovered.svt"
```

Only use the output after a successful exit. The [reader](../../remote/format2/guarded-replay.ts) compares the original writer, both journal identifiers, exact frozen bytes and any scheduled clock. It requires no pending reservation and all seven acknowledged request and response pairs. Lean rechecks the signed record without contacting a signer. Missing or mismatched evidence stops replay without writing a tally. The command cannot complete a partial count or restart the voting service.

## Transfer and recovery

The interactive poll keeps the same writer. Both lower-level handoff exercises require two logins with the full ten-function grant set. The packaged supervisor uses eight and refuses a promoted writer on replay. A [writer handoff](../../docs/hosting.md#format-2-writer-handoff) moves one ordinary election between logins on the same primary. [`transferWriter`](transfer.ts) checks the signed interval, exact retained history and freeze status under the source lock. For a scheduled election it also requires an exact match between the retained and primary `high` values, then copies `high` unchanged. The old election row remains reserved. The former login cannot complete a pending slot after the transfer.

For a **guarded count**, [`transferFrozenCount`](../../remote/format2/frozen-transfer.ts) coordinates a separate owner-only path. It requires a frozen election with no pending ballot. PostgreSQL must hold exactly the five completed stages through `guardians`. The original close ledger at serial 16 and the signer must agree on every byte of the first *k* signed contest rows, with [1 ≤ k < n ≤ 256](../../docs/spec/frozen-count-handoff.md#where-can-the-count-stop) for *n* contests. The signer must have confirmed those rows without granting the next request. Keep both writers stopped and retain the independently protected decision and latest signer checkpoint.

The owner supplies [`frozenPrimary`](transfer.ts) with both writer logins and the election pins. The [primary reader](frozen-primary.ts) checks the database and role identities, replays the history and checks that any scheduled poll has reached its signed cutoff. Under the election lock, the owner rechecks the approved state and transfer decision before moving the rows and retiring the source. The writer grants stay unchanged. Wait for signer promotion and reservation authority activation before resuming at the first unsigned contest.

Run `./deploy/test-postgres.sh deploy/postgres/test-frozen-handoff.ts` to rehearse [restarting the same transfer](../../docs/hosting.md#guarded-count-handoff) after a lost reply. The test moves a three-contest election after two rows and a two-contest district election after one row. It checks all four district admissions, including a credential replacement and the later ballot. Once authorized, the transfer refuses a different successor, a replacement signer or a shorter ledger.

A refused request can advance `high` without changing the witnessed history. The [clock test](test-window.ts) shows that a fresh retention file with identical signed bytes but an older clock cannot authorize a transfer. There is no automatic repair. The retained file cannot reconstruct a pending reservation or the close journal, and losing or rolling back both copies together defeats this check.

The [primary-loss test](test-primary-loss.ts) drops a disposable database during intake, after freeze and at seven interruptions during a guarded close and count. An exact backup with all acknowledged stages can reuse the next independently retained response. A backup missing an acknowledged stage stops before signing. See the [recovery limits](../../docs/hosting.md#losing-the-primary-database) before attempting recovery.
