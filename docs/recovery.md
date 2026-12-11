# Live checkpoints and a controlled writer handoff

For the interactive Format 2 poll, choose the procedure that matches what is still running.

- **The terminal is still open.** [Restart the voter site](organizer.md#restart-the-voter-site-during-a-poll) with the original signing devices. After a confirmed freeze, restart restores the dashboard without reopening intake.
- **The primary recorded one witnessed request but its reservation is still pending in the journal.** Keep voting stopped. For the original test stores only, [check whether you can acknowledge the recording](#acknowledge-one-committed-recording).
- **The count finished and the poll stopped.** [Export the signed record](organizer.md#recover-the-signed-record-after-closing) from SQLite or PostgreSQL using the original journals and the two approved election codes. Replay needs no signing keys.
- **A database or journal is missing or suspect.** Keep intake paused. [Compare stopped copies](hosting.md#compare-stopped-copies) and preserve the originals. Matching histories alone cannot establish who may sign or whether a reservation was lost.

The [interactive supervisor](../scripts/dev/poll-recording.ts) always binds its recorder to a reservation authority. The [ordinary PostgreSQL writer handoff](hosting.md#format-2-writer-handoff) refuses these elections. The [separate frozen count handoff](#hand-off-a-frozen-count) is a test interface for an independently provisioned signer. Neither operation is an organizer role change.

## Independent reservation journal

In Format 2, two copies of the same signed history can disagree about an unfinished ballot or whether voting has stopped. The [reservation journal](../remote/format2/reservation-custody.ts) holds the election pins, active writer, prior writers, last acknowledged size and root, freeze phase and any exact pending request. The credential and payload are separate byte strings. Treat this as private voting material.

The [SQLite adapter](../remote/format2/sqlite-custody.ts) changes the journal in a transaction only if the entire previous state still matches. An explicit fence stops the old writer. The journal’s `promote` action requires a fenced writer and an open election. A pending reservation blocks promotion as soon as it has a signer checkpoint or a saved witness note. A missing journal, an interrupted write that left unmatched copies or a missing pending request stops intake. A recovered copy cannot authorize its own promotion.

The [Quint replay](../specs/mbt/reservation-journal.ts) checks the journal with a simulated primary and witness. The [PostgreSQL test](../deploy/postgres/test-custody.ts) saves the outstanding request before the primary reservation commits, loses the primary and tests a backup taken in the same second. Its signed head and clock match. The journal still refuses the backup.

### Guarded intake rehearsal

The [recording coordinator](../remote/format2/coordinator.ts) also supports ordinary stores for direct callers. Both interactive backends require the writer and journal from first creation. The [SQLite](../tests/test_custody_dispatch.ts) and [PostgreSQL](../deploy/postgres/test-custody-dispatch.ts) integration tests pass that binding directly to the recording store. PostgreSQL also checks the connected login. Scheduled polls require the retained clock. Run `make retention-test` for SQLite and `make hosted-format2-test` for both.

1. Save the exact reservation in the separate journal while the primary reservation is still uncommitted. If the primary transaction fails, the mismatch pauses intake.
2. Read back the committed reservation. Check the active writer, pins, prior history and exact request. Use the saved witness note if present. Otherwise the supervisor [collects the two signatures](#resume-an-admission-signature).
3. Lean verifies the witnessed extension against that request. Before the primary commits the extension, the journal saves the first verified note, the new size and root, and the SHA-256 digests of the exact SVA1 packets before and after the append. This write compares the full reservation and writer state without advancing the reservation serial.
4. Commit the extension in the primary. Read back both histories, the slot and the note under a fresh lock. Recheck the writer and journal, then write and read back the acknowledgment of the new head. The supervised poll also saves the full history in `prefix.sqlite` before returning the result.

**If the primary transaction rolls back after step 3**, keep the original stores intact. With the same reservation still pending on both sides, an exact retry rechecks the saved note in Lean and uses it without calling the witness again. The journal keeps the note through acknowledgment and freeze until the next reservation. A caller that supplies its own signing callback must handle interruptions before the note is saved.

The [restart test](../tests/custody-winner.ts) interrupts primary writes for a key replacement and a ballot on both backends. The [process interruption test](../tests/test_custody_crash.ts) checks which journal writes survive a stop on either side of commit.

### Resume an admission signature

For each ballot or key replacement in a supervised SQLite or PostgreSQL poll, the [admission signer](../remote/format2/admission-signer.ts) uses `admission-<position>-signer.sqlite` in the private poll directory. The position is the zero-based log index. The original `reservation.sqlite` holds the signer’s identity, revision and state digest. Each step advances this checkpoint without changing the reservation serial. The journal commits the checkpoint before the signer commits its matching update. An interruption between those writes blocks restart.

For a fresh ballot, the recorder and signer start [separate Lean checks](spec/submission-wire.md#independent-proposal-preparation) of the prior history at the same time. Only the recorder sees the incoming ballot during this step. The signer gets the ballot from the committed reservation after checking the authority, the election pins and its own retained copy of the history. Each attempt owns both processes and discards them when it ends.

An interrupted check before reservation can be retried as a fresh submission. After reservation, preserve the pending bytes and resume from the journal. Recovery and key replacements use the standalone check. [The restart test](../tests/test_poll_recording.ts) stops the signer’s verifier at ballot dispatch and checks that the pending ballot can resume without a prior key call.

The signer fixes one timestamp for the note. It waits for both files to record permission to use the intake key, calls it, then saves the signature only after [Lean verifies it](spec/submission-wire.md#sign-a-test-checkpoint). It follows the same steps for the witness. On a [voter-site restart](organizer.md#restart-the-voter-site-during-a-poll), the supervisor checks the pending request against the original writer, retained history and enrolled keys before using any saved result.

| Last matching state | What can resume |
| --- | --- |
| No signing grant yet | Start the intake signature, keeping the original timestamp if already set. |
| Verified intake signature | Recheck it and request only the witness signature at the saved time. |
| Both verified signatures | Reassemble and check the exact note without either key. A note already selected by the journal must match. |
| A grant without a saved, verified reply | Stop. The key may already have run. The signer reports `witness-signer-unresolved`. |

**Keep signing paused** if a required file is missing, the signer and checkpoint disagree or a grant is unresolved. Preserve the original files. Never replace one or try to resume from a backup. A coordinated rollback can hide past key use because both files share one supervisor.

The journal keeps the checkpoint through note selection. Acknowledgment clears the checkpoint and leaves the exact note in place. Keep the signer file with the poll. The next position uses a new file.

### Acknowledge one committed recording

Use this procedure only after an interruption during a test poll, before freeze. The primary must already contain the witnessed ballot or credential change at the exact position reserved in `reservation.sqlite`. The journal must still hold the exact verified note for that reservation. This procedure cannot install a missing primary entry. Startup never performs this repair.

**Confirm the original writer and stores first.** Stop the supervisor and every other writer. You must know independently that you have the original live primary and both current journals. A restored backup or a matching signed head cannot establish that. If any copy was restored, the writer changed or the evidence is uncertain, stop and [compare the copies](hosting.md#compare-stopped-copies). Keep the originals for investigation.

Use the definition pin (`PIN`) and election code (`CODE`) saved at approval, each 64 lowercase hexadecimal characters. Set `PREFIX` to the original `build/reviews/<id>/private/prefix.sqlite` path beside `reservation.sqlite`. Keep the directory and files private to their owner. The command refuses linked files, SQLite sidecars and a closing ledger. Never delete a file to make the check pass.

Run `make poll-cli` in the checkout. For **SQLite**, keep `test.sqlite` in the same directory and run

```sh
node scripts/dev/acknowledge-recording.ts "$PIN" "$CODE" "$PREFIX" --confirm
```

For **PostgreSQL**, keep the original database running with all application writers stopped. Run `make hosted-install` and use the [original writer settings](organizer.md#run-the-poll-with-postgresql) for `SV_POLL_SOCKET`, `SV_POLL_DATABASE` and `SV_POLL_USER`. Then run

```sh
node deploy/postgres/acknowledge-recording.ts "$PIN" "$CODE" "$PREFIX" --confirm
```

The [recovery check](../remote/format2/recover-ack.ts) verifies the writer, election pins, journal identity and pending bytes against the committed extension. The note, new head and both history digests must match the journal. Even a [different valid signature at the same root](../deploy/postgres/test-recover-ack.ts) fails. Scheduled clocks must also agree. The prefix must end at the exact predecessor or the committed extension. The command saves the extension if needed and checks both consecutive packets before acknowledging the recording. It checks the complete journal entry without opening the admission signer file. It leaves the primary unchanged and never signs, issues a receipt or restarts voting.

If interrupted after retention, repeat the command only while the original reservation is still pending. An already acknowledged request has no pending entry, so a new command refuses it. On any unexplained failure, keep the poll stopped. A successful acknowledgment does not recover the supervisor’s [retired test devices](organizer.md#restart-the-voter-site-during-a-poll).

The [command test](../tests/test_acknowledge_recording.ts) interrupts both backends after the primary commit. It checks that an ordinary restart refuses the mismatch and that the original receipt can be recovered after acknowledgment without a second witness signature.

### Interrupted clock write

The [stopped repair procedure](hosting.md#repair-an-interrupted-clock-write)
covers one specific gap. The retained clock advanced, the original primary
transaction rolled back and every reservation has a verified outcome.
Use the original writer and an independent record of the latest signed
history. Keep the supervisor and signing devices stopped. If a reservation
is outstanding, investigate that request first. A clock repair cannot
acknowledge a ballot or resolve an uncertain signature.

### Guarded restarts

Each new primary stores either `ordinary` or the independent journal’s random 32-byte identifier. Guarded setup requires a fresh journal with the same writer, verified opening and election pins. The recorder checks the identifier at open and under the primary lock. It compares the current writer, head and pending request with the journal before resuming. A different journal for the same election fails even when its contents otherwise match.

The [SQLite](../tests/test_custody_restart.ts) and [PostgreSQL](../deploy/postgres/test-custody-restart.ts) tests reopen empty, pending and acknowledged elections. They also exercise omitted and substituted bindings. The ordinary PostgreSQL `transferWriter` operation refuses a guarded source. The [frozen count rehearsal](#hand-off-a-frozen-count) uses a separate supervisor.

**Recover a frozen dashboard.** After an acknowledged freeze, the [read-only recovery path](../remote/format2/recorder-close.ts) checks the writer, reservation identifier, exact frozen history, both markers, an empty pending slot and the scheduled cutoff where applicable. It can recheck a completed replacement for display. It cannot issue a receipt, sign a request or advance the count. Only a separate operator request can continue closing at that same head. An unacknowledged freeze still requires the [same-head retry](#recovering-an-interrupted-freeze).

The [supervised SQLite test](../tests/test_poll_recording.ts) interrupts a key replacement and a close, then checks recovery and refusal of substituted or rolled-back stores. The [browser journey](../tests/test_poll.ts) compares the downloaded result with the export after shutdown on both backends.

**Journal compatibility.** The independent SQLite reservation journal requires `user_version = 6`. Version 5 could save the complete witness note but had no checkpoint for a partly signed admission. The [compatibility tests](../tests/test_custody_identity.ts) and [journal tests](../tests/test_sqlite_custody.ts) reject older versions and malformed schemas. The primary and retained prefix have separate schemas. Preserve the original files for [offline comparison](hosting.md#compare-stopped-copies). There is no automatic migration. Use fresh stores and a new test election for the rehearsal.

### Recovering an interrupted freeze

A **freeze** fixes the last accepted history before close. Three stores must agree before the writer can report success. The independent authority records the decision, the primary marks the exact log head, and the retained prefix preserves the witnessed history and its own marker. Keep all three files or databases. A signed history alone cannot tell you whether voting may continue.

Call `freeze(expected)` through [`withRetention`](../remote/format2/retained-store.ts). The raw guarded store refuses this call with `custody-unsupported`. The caller supplies the expected size and root. The [coordinator](../remote/format2/custody-dispatch.ts) verifies the history in Lean and compares the exact bytes with the retained copy. For a scheduled poll it first commits the clock observation, including on a stale request or a pending reservation. Before starting a freeze, the signed cutoff must have been reached and the primary and retained clocks must agree. A manual rehearsal has no scheduled cutoff. In either case, finish any previously reserved request and check the resulting head before starting a freeze.

Once the authority records `intent`, intake returns `recording-frozen` even for an exact retry of a previously issued receipt. The only permitted recovery is to retry the freeze at that same head. After restart, reopen the original stores with the active writer and the same authority identifier, then attach the retained prefix. Reading state reports the primary marker. It cannot complete an interrupted freeze.

| Authority phase | Primary marker | Retained marker | What the same-head retry can do |
| --- | --- | --- | --- |
| `open` | Absent | Absent | Check the cutoff and pending work. If eligible, record intent before writing either marker. |
| `intent` | Absent | Absent | Write the primary marker, retain it, then acknowledge the freeze in the authority. |
| `intent` | Present | Absent | Write the retained marker and acknowledge the freeze. |
| `intent` | Present | Present | Recheck both stores and acknowledge the freeze. |
| `frozen` | Present | Present | Return the same history without advancing the journal. This covers a lost final reply. |
| Any phase | Absent | Present | Stop. The primary marker must precede the retained marker. |
| `open` | Present | Either | Stop. The authority has no freeze intent for this primary marker. |
| `frozen` | Either | Absent | Stop. The authority acknowledged a retained marker that is now missing. |

Each retry requires matching pins, the active writer, the exact history and no pending request. A fenced writer, an unavailable store or a changed head stops the retry. Preserve contradictory copies for investigation. Never recreate a missing marker by hand. For scheduled polls, the two durable clocks must still agree at or beyond the cutoff. The host clock can move backward after intent. The retry uses the saved observation. Even matching copies below the cutoff cannot complete that intent.

The [SQLite interruption test](../tests/test_guarded_freeze.ts), [scheduled replacement test](../tests/test_custody_window.ts) and [PostgreSQL rehearsal](../deploy/postgres/test-guarded-freeze.ts) exercise lost replies, interrupted writes and rollback. The [bounded model](../specs/guarded-freeze.qnt) explores the ordering and a [replay test](../specs/mbt/guarded-freeze.ts) checks its scenarios. None establishes that a recovered database is the latest copy.

### Voting signature rehearsal

What happens if the voting officer signs twice because the first reply was lost? Both signatures can be valid yet produce different log entries. The next officer must see the canvass statement derived from the one entry that won. The [voting close test](../tests/test_voting_close.ts) checks that two valid signatures lead to different statements and only the winning one is used.

The [dispatch test](../tests/test_close_dispatch.ts) uses a voting signer and two SQLite journals with **a test double for the primary database**. It interrupts a commit and reopens both journals. The [process interruption test](../tests/test_recorder_signature_crash.ts) forces four exits, first at the close ledger and then around the SQLite recorder’s write-ahead log and acknowledgment. The crash test stops at the **unsigned canvass statement**. The dispatch test also checks the signed canvass and its witness.

The rehearsal starts after the reservation authority has acknowledged the freeze. The [SQLite close ledger](../remote/format2/sqlite-close-custody.ts) has its own identifier and records the reservation journal’s identifier, the election pins, active writer and frozen head. The close ledger requires schema version 4. It refuses earlier files, including version 3, which stored only complete counts. Start a fresh rehearsal instead of replacing a ledger for an existing election. The separate [reservation journal](#guarded-restarts) requires version 6. On restart the recorder checks both journal identifiers, the pins, frozen size and root, and the SHA-256 digest of the exact supplied history against its stored binding. Reopening a missing database fails. Creating a fresh one cannot establish what the earlier primary committed.

The [shared finalizer](../remote/format2/finalize.ts) verifies the supplied history against the pins and expected head. It reconstructs up to seven requests in order. Each binds the election, frozen size and root, guardian mode, stage and exact input bytes.

1. The `freeze` stage binds the complete frozen history to the chosen mode, `rehearsal` or `external`. Its response is the single byte `0x01`. This step needs no signer and cannot freeze an open poll.
2. The `voting` stage uses the voting close statement derived by Lean. Only that statement goes to the signer. The [dispatcher](../remote/format2/close-dispatch.ts) checks the active writer and exact request before the call and again when the reply arrives. The signer and Lean run outside the primary transaction. Lean verifies the signed entry and body against the frozen history and derives the next statement.
3. The `canvass` signer receives the statement derived from the winning voting entry. If another caller retained a different valid canvass row first, Lean rechecks that winner and derives the checkpoint from it.
4. The `close-witness` signer receives the checkpoint covering both winning entries. Lean checks the returned note against the frozen history and those two rows. Only after the recorder and ledger acknowledge the witness response does the caller receive the closed record (`SVT1`).
5. The ledger binds the `guardians` request to that exact closed record, including its witness note. The external guardian callback receives the encrypted products, number counted and canvass root. Lean checks the returned opening proofs and derives the count statements. In rehearsal mode it generates the statements from public test material and compares them on replay.
6. The `counts` request contains the ordered statements. Each signer receives one statement. The dispatcher checks the writer and the entire request before and after every callback. Lean verifies each growing prefix before the ledger commits the new signed row. It then checks the entire batch for complete contest coverage before the primary records it.
7. The `count-witness` signer receives the checkpoint for that winning batch. Lean checks the final note and tally. The dispatcher reads back the ledger acknowledgment before returning the result.

For each stage the ledger saves the request before issuing it. The first verified response retained there wins. A concurrent caller that gets a different winner must verify that winner and use its result. The dispatcher inserts the winning pair in the primary, then reads the committed pair in a **new transaction** before acknowledging it in the ledger. Only then may the next stage start or its result be returned.

Each [supervised close signer](../remote/format2/close-signer.ts) keeps its own result before replying to the recorder. The supervisor supplies the public key digest captured at setup. [Lean checks enrollment](spec/tally-wire.md#from-witnessed-admissions-to-a-final-packet) and prepares the exact statement against the frozen history. The supervisor provisions the canvass signer after the voting row is acknowledged and before the first canvass request. The signer binds the voting request and its exact signed response. A [different valid signature](../tests/test_canvass_signer.ts) on the same statement cannot replace it. The signer checks the original authority, ledger, writer generation and request. It records a pending operation before invoking the key, then verifies and saves the resulting row before releasing it. A separate checkpoint commits to the signer instance, election, frozen bytes, request, key and phase.

**A missing response can mean two things.** If the signer saved the row, an authorized retry can recover those exact bytes. If only the pending operation survives, nobody can tell whether the key ran. Leave the poll paused. A missing file or a discrepancy between the checkpoint and signer also blocks restart, including an interruption between their initial creation. Preserve both files for investigation. The [model](../specs/README.md#recovering-a-voting-close-signature) starts with both stores provisioned.

**Interrupted setup.** The [supervisor test](../tests/test_poll_witness.ts) kills the process after each of four commits before any signature is requested. An empty checkpoint alone, two empty schemas and a checkpoint ahead of the signer all prevent restart. Retrying leaves those files and the reservation and close journals unchanged. When both files contain the same initial state, the authorized writer can reopen them. A fenced writer cannot. Preserve a partial pair. Recreating a signer would require [independent evidence that no signer was issued](../specs/README.md#provisioning-a-signer-before-its-first-request).

The [SQLite test](../tests/test_recorder_signature_crash.ts) signs once and terminates four successive processes with `SIGKILL`. Recovery runs without the voting key.

| When the child stops | What survives and how the next process proceeds |
| --- | --- |
| After the signer saves the row, before the close ledger commits it | The ledger still shows a pending request. The original signer and checkpoint supply the verified row without a second key operation. |
| After inserting the voting row, before the primary commit | SQLite rolls back the insert. The ledger still holds the winner. Reverify it and insert the same pair without signing again. |
| After the primary commit, before the ledger acknowledgement | The primary contains the exact winning pair. Reverify it, reread the committed bytes and acknowledge them without inserting a second row. |
| After the ledger acknowledgement, before returning the statement | Both copies agree. Replay returns the same unsigned canvass statement without changing either copy. |

The [rollback test](../tests/test_recorder_close.ts) restores an earlier primary that lacks the acknowledged voting row. Replay stops and leaves the row missing. These checks exercise process termination with the files intact. They do not establish recovery after a disk failure or loss of one of the independent journals.

Replay also stops if the primary contains an unchosen or conflicting response, the mode changes, the writer is fenced or the frozen head differs. The [bounded model](../specs/guarded-close.qnt) explores interruption and competing replies under an independently preserved authority. The [ledger tests](../tests/test_close_custody.ts) compare all 22 ledger states with all 128 subsets of the seven primary rows. The [canvass model](../specs/README.md#releasing-a-verified-close) follows the winning rows through witness acknowledgment.

The [SQLite race test](../tests/test_recorder_close_race.ts) starts two live callers. Both derive the same canvass statement from the winning signed entry. In a separate run, a database trigger changes an inserted row. Reading the row back catches the change before commit. A retry uses the independently retained winner.

### Resume setup before a signer has been issued

A custodian can now rehearse interrupted setup with a [separate issuance
record](../remote/format2/signer-provisioning.ts). The [close adapter](../remote/format2/provisioned-close.ts)
uses the same Lean enrollment checks and verified messages as the supervised
voting and canvass signers. The regular poll still stops on partial files.
This procedure starts with custody arrangements made **before** setup.
An existing pair of files cannot supply its own independent issuance history.

The custodian approves one voting or canvass role, its public key, both
election pins, the frozen history, the writer generation, the reservation
and close journals, and three absolute file paths. For canvass the approved
scope also includes the exact acknowledged voting request and response.
Keep the decision file under separate control from the signer and checkpoint.
Give the authenticated writer only the signing callback. The callback has
no way to identify the person or process that invokes it.

1. Call `openCloseProvisioning(stage, files, scope, true)` once to plan
   issuance. Use `createCheckpoint()` to create an exclusive empty checkpoint
   with the custodian’s random identifier. Call `confirmEmpty()` to verify
   that identifier and record the unused authorization.
2. If setup stops, open the original decision by omitting the last argument.
   A planned decision with the original empty checkpoint can resume at
   confirmation. An unused decision still requires that checkpoint, no
   signer file and no request for the role. Only the custodian can choose
   `issue(key)`. A normal `reopen(key)` requires a complete pair.
3. The signer creates its file exclusively. The decision records the new
   signer identity before the checkpoint and local signer commit revision
   zero. Each later revision commits in the same order. Stop on a missing
   registered file, a partial signer or any disagreement. Preserve all
   copies for investigation. Never recreate the decision as a recovery step.
4. The custodian can call `fence()` to withdraw the role. The handle that
   already won a signing grant can retain its verified reply after withdrawal.
   It must withhold that reply from the writer. Close each signer before
   closing the custodian.

The [close test](../tests/test_provisioned_close.ts) restores the empty local
files before the first request, replays a lost voting reply and checks all
three durable copies after fencing the canvass signer. The [process test](../tests/test_signer_provisioning_crash.ts)
uses a real witness store with simulated authorization. It interrupts seven
commits and starts two issuers together. Run these tests with
`make retention-test`. The [Quint model](../specs/README.md#provisioning-a-signer-before-its-first-request)
checks a single grant even if the process stops before the first
local write. In the control run, restoring the custodian’s unused decision
as well allows another grant. Keep that decision outside the local backup
and verify its freshness before resuming.

The role fence and issuance decisions share a transaction lock. The separate
reservation authority is checked at each boundary. Its withdrawal and the
local decision are separate database operations. Production still needs
authenticated channels, a custodian protected against rollback and a common
ordering for writer withdrawal and admission. Losing a signing result after
the grant still leaves the operation unresolved.

### Recovering a partly signed checkpoint

The supervised poll needs two signatures on each of two notes. The `close-witness` note covers the voting and canvass rows. The `count-witness` note covers the final count. At each stage the [signer](../remote/format2/witness-signer.ts) checks the enrolled keys and reconstructs the checkpoint from the frozen history and acknowledged rows. It saves one timestamp for that stage, then calls the intake key and the witness key in order.

If the close is unconfirmed, choose **Retry the same request** at the frozen head. If you need to [restart the voter site](organizer.md#restart-the-voter-site-during-a-poll), keep the terminal running and preserve the four witness files [listed below](#connecting-the-recorder-to-the-close-ledger). Each signer file has a separate checkpoint file that records its identity, revision and state digest.

| What survived | What a retry can do |
| --- | --- |
| The request and timestamp, before either key was granted work | Start with the intake key at the saved time. |
| A verified intake signature, before the witness grant | Recheck the saved signature and ask only the witness to sign at the original time. |
| Both verified signatures | Rebuild the identical note without either key call or a new clock reading. |
| A grant for either key without its verified result | Stop. Even if the stores reopen, `witness-signer-unresolved` blocks signing. A crash just before using a key looks like a lost reply just afterward. |

A [missing file or changed roster](../tests/test_poll_recording.ts) or a mismatch between the [signer store and its checkpoint](../tests/test_witness_store.ts) also stops recovery. Preserve the originals. If the writer loses authority during a call, the signer can [retain a verified reply](../tests/test_witness_signer.ts) but must withhold the note.

The [SQLite test](../tests/test_poll_witness.ts) forces four process exits. At each stage it stops after saving the intake signature and, on a separate copy, just after granting the witness operation. The first path reuses the original signature bytes and timestamp. The second stays blocked.

The [PostgreSQL test](../deploy/postgres/test-voting-signer.ts) aborts four writes to the separate SQLite close ledger, one for each close signature and one for each completed note. Each restart uses a new database connection. With all signing callbacks disabled, the last restart finishes the zero-turnout tally. Offline replay returns the same bytes.

The [Quint model](../specs/README.md#recovering-checkpoint-signatures) covers one note at a time and assumes an independently preserved checkpoint. The local tests keep the keys available outside the interrupted recorder. The files cannot restore a lost key or detect a coordinated rollback of every copy.

#### Opening with two of three witnesses

The [opening rehearsal](../tests/test_opening_witness.ts) uses a fresh signed definition and the same signing journal. Lean accepts intake plus any two enrolled witnesses. One witness can be offline when the group is chosen. Intake alone, a single witness with intake, or all witnesses without intake fail the election check.

The test fixes the participants and signing times before the first grant. Three forced exits cover a saved first witness reply, an unresolved final grant and a saved final reply. Restart rechecks the original signatures and times. It cannot substitute a different witness for an uncertain call. This is a synthetic opening test. The supervised poll still uses one witness.

### Connecting the recorder to the close ledger

The [SQLite recorder](../tests/test_guarded_canvass.ts) and [PostgreSQL recorder](../deploy/postgres/test-guarded-canvass.ts) use the same [close procedure](../remote/format2/recorder-close.ts). Both write the close and count to the election’s own journal. The supervisor keeps the following records under `build/reviews/<id>/private/`. These separate files share the same operator in the interactive poll.

| Record | What must survive |
| --- | --- |
| `prefix.sqlite` | The exact frozen history and the highest observed clock reading for a scheduled poll |
| `reservation.sqlite` | The current writer, last saved intake note if any, acknowledged freeze, identity of the original close ledger and hash of the frozen history |
| `close.sqlite` | The exact request, chosen signed bytes and acknowledgment for each stage |
| `voting-signer.sqlite` | The voting signer’s identity, pending grant or verified signed row |
| `voting-checkpoint.sqlite` | The expected signer identity, revision and digest of the bound state |
| `canvass-signer.sqlite` | The canvass signer’s identity, pending grant or verified signed row |
| `canvass-checkpoint.sqlite` | The identity, revision and digest bound to the acknowledged voting response |
| `close-witness-signer.sqlite` | The close checkpoint request digest, timestamp, pending grant and any verified signatures |
| `close-witness-checkpoint.sqlite` | The expected identity, revision and state digest for the close note signer |
| `count-witness-signer.sqlite` | The count checkpoint request digest, timestamp, pending grant and any verified signatures |
| `count-witness-checkpoint.sqlite` | The expected identity, revision and state digest for the count note signer |

Only the first three files and the primary are needed for [read-only export](organizer.md#recover-the-signed-record-after-closing) after a completed count. The other eight files protect signing during live recovery.

Start with a guarded recorder wrapped in `withRetention`. Finish `freeze(head)` explicitly. Once acknowledged, create a [close ledger](../remote/format2/sqlite-close-custody.ts) against that authority. Keep the original ledger for every retry.

1. Call `bindClose(head, ledger)`. The authority records its choice first. The recorder commits the same ledger ID and history digest. A fresh transaction checks the binding before the authority acknowledges it. If a write was interrupted, repeat this call with the **same ledger**.
2. To inspect the unsigned canvass statement first, call `prepareCanvass(head, ledger, mode, voting)` with the expected guardian mode and voting signer. Lean authenticates the frozen history outside the transaction. Under the writer lock the recorder checks both freeze markers, the exact history, the empty pending slot and both ledger identities. For a scheduled election the two retained clock readings must agree and reach cutoff. No fresh time sample is taken.
3. Call `prepareClosed(head, ledger, mode, { voting, canvass, witness })` to obtain the **witnessed closed record**. This call can start directly after binding or resume from the voting signature. After a lost reply, repeat the same call. A verified winner already in custody can be installed in the primary without another signing call. An acknowledged pair missing from the primary stops recovery.
4. To obtain the **verified tally**, call `prepareTally(head, ledger, guardians, ops)` on the retained recorder. Supply either the external guardian callback or the explicit value `"rehearsal"`. Keep the same mode for every retry. The call can start directly after binding and returns both the closed record and the tally.

The [shared rehearsal](../tests/guarded-canvass.ts) runs on [SQLite](../tests/test_guarded_canvass.ts) and [PostgreSQL](../deploy/postgres/test-guarded-canvass.ts). Both databases run all seven stages for a single contest with zero turnout. The tests exercise competing canvass and count signatures, an external guardian response with empty groups and a restart after interrupted writes. Ordinary replay must refuse even when all seven rows are present and only the independent acknowledgment is missing. If an earlier row changes while the witness response is being installed, the transaction rolls back. A restart uses the independently saved response. The dispatcher reads back the final acknowledgment itself before releasing the closed bytes.

If a restored database has the same ballots but predates the acknowledged binding, even an explicit retry of `bindClose` must stop. The [binding model](../specs/README.md#binding-one-close-ledger) checks this case. The [SQLite crash test](../tests/test_close_binding_crash.ts) stops the writer after intent, on either side of primary commit and after acknowledgment. Every restart refuses a substitute ledger. Preserve the files for investigation. A replacement ledger cannot establish the original choice.

New SQLite recorder databases use schema version 2. Version 1 supports its earlier operations but cannot bind a close ledger. PostgreSQL needs the [current writer grants](../deploy/postgres/README.md#prepare-a-guarded-canvass). The interactive poll calls `prepareTally` in rehearsal mode with temporary test signers. The [separate count signer](#run-the-local-count-signer) is optional in the test harness.

**After shutdown**, the [SQLite](../remote/format2/sqlite-replay.ts) and [PostgreSQL](../deploy/postgres/replay.ts) export commands use [guarded replay](../remote/format2/guarded-replay.ts). They read the stopped journals beside the supplied prefix and check the complete primary against them. The original writer, exact frozen history and clock, bound ledger and all seven acknowledged responses must agree. A complete primary cannot replace a missing acknowledgment. Keep all writers stopped and preserve any SQLite sidecars. See [the commands and required files](organizer.md#recover-the-signed-record-after-closing).

### Recovering the count

Suppose an election has two contests and the recorder stops just after saving the first signature. When you reopen the original stores and repeat `prepareTally`, Lean checks the saved row against the witnessed close and the first guardian-derived statement. Only the second statement still needs a signature. If the recorder stopped before saving the first signature, the request can repeat. The [local count signer](#run-the-local-count-signer) checks its own durable slot before using the key again.

The signing request covers the complete ordered list. The [independent ledger](../remote/format2/sqlite-close-custody.ts) keeps each verified entry and signed body until all contests are ready. With ordinary count callbacks, two callers can obtain different signatures for the same statement. Only one pair can occupy a position. The losing caller stops. Once the operator confirms that a race explains the mismatch, a fresh attempt rechecks the winning bytes. Investigate any unexplained mismatch before retrying.

| Interruption | What to expect on restart |
| --- | --- |
| After saving some rows | Verify the saved prefix, including predecessor fingerprints, and ask for the next missing signature. |
| After saving the last row | Verify the entire prefix and run the complete proposal check without another count signature. |
| While replacing the temporary rows with one batch | The independent ledger holds either all original rows or the identical complete batch. |
| After saving the batch | The recorder may install the verified batch if its acknowledgment is pending. An acknowledged batch missing from the primary stops recovery. |

The primary database receives a single complete count. Only a committed reread and independent acknowledgment allow the count witness to sign. Both [SQLite](../tests/test_count_recovery.ts) and [PostgreSQL](../deploy/postgres/test-count-recovery.ts) run the [two-contest test](../tests/count-recovery.ts) with external guardians and in rehearsal mode. The [process test](../tests/test_count_crash.ts) kills the SQLite writer before and after each of the two appends and before and after replacing them with the batch. The [model replay](../specs/mbt/guarded-tally.ts) uses a real independent ledger and simulates the primary and reservation authority.

The ledger permits up to 256 contiguous pairs and 16 MiB including framing. Its checksum covers their order and bytes. Each append compares the preceding state and rereads the result. The primary alone cannot detect a coherent rollback of partial progress that it never received.

The [Lean count session](spec/tally-wire.md#verify-successive-signed-contests) opens the witnessed close once per attempt. The host replays any saved rows in order, compares each returned statement with the guardian-derived request and then asks for the first missing signature. When a verifier fails, the host drains any external work already under way before returning. A new attempt uses a new verifier and the original ledger. The complete proposal and final witness checks still run separately. [Compare the timings](benchmark.md#count-recovery) before sizing a rehearsal.

### Run the local count signer

In this opt-in Format 2 rehearsal, the recorder can retry a lost count signature by asking the key holder for its saved result. Use fictional data and the repository’s pinned Node and Lean toolchains. Run the following commands from the repository root.

```sh
make poll-cli hosted-install
node tests/test_count_key.ts
node tests/test_count_key_enrollment.ts
node tests/test_count_signer_pipe.ts
node tests/test_count_signer_recorder.ts
node tests/test_count_signer_crash.ts
./deploy/test-postgres.sh deploy/postgres/test-count-signer.ts
```

The key and pipe tests check role restrictions, request framing and failure handling. The SQLite and PostgreSQL recorder tests create a private directory and a two-contest election, start a signer child, interrupt the count, and check which exact signed bytes survive retry. They remove their test files afterward. SQLite uses rehearsal guardian responses. PostgreSQL exercises the external guardian callback in a disposable cluster created by an ordinary user. Set `PG_BINDIR` to the directory containing `initdb` and `pg_ctl` when needed. [Shared recorder rehearsal](../tests/count-signer-recorder.ts) · [PostgreSQL prerequisites](hosting.md#reproduce-without-a-cloud-account)

**Provision the test key before creating the election.** In a private directory owned by the custodian (mode `0700`), call `provisionTestCountKey(keyPath)` with a fresh file path. It creates the secret file with mode `0600` and returns the public key. Enroll its public key as **canvass record key 0** and set the canvass threshold to **1**. Set `keyDigest` to the lowercase SHA-256 of the raw public key bytes. Before granting a signing slot, Lean checks the digest, role, index and threshold against the authenticated closed election. A second record key or a canvass row key fails this check. The fixture gives the canvass operator a capability scoped to close rows. The count signer opens the key for count rows. [Key provisioning](../remote/format2/test-count-key.ts) · [Election fixture](../tests/two-contest-fixture.ts)

**Bind the signer to the frozen election.** Freeze the retained recorder and bind its close ledger as described [above](#connecting-the-recorder-to-the-close-ledger). The signer binding contains `pins`, `head` (size and root), `historyDigest` (SHA-256 of the exact frozen SVA1), `reservationId`, `closeId` and `keyDigest`. Use the trusted, acknowledged binding. Create a fresh checkpoint with `openCountSignerCheckpoint(checkpointPath, true)`, then create the signer store with `openCountSignerStore(storePath, checkpoint, binding, writer)`. Its initial writer is at generation 0. On restart, reopen the original checkpoint and store with the same binding and omit their creation arguments. [Signer store](../remote/format2/count-signer-store.ts)

**Launch the key holder from the trusted supervisor.** Write an owner-only JSON configuration file (mode `0600`) containing the binding, writer, generation and five absolute paths. Set `keyPath`, `storePath` and `checkpointPath` to the files above, `authorityPath` to reservation custody and `closePath` to the close ledger. Start a child using `startTestCountSignerEndpoint(configPath, keyDigest)` with the absolute configuration path. The supervisor keeps the endpoint handle for shutdown and passes only `endpoint.client` to the recorder. The client sends signing requests and observations of the recorder’s progress over private stdin/stdout pipes bound to the configured writer and generation. File paths, caller identity and fence commands stay outside the request protocol. [Endpoint](../remote/format2/test-count-endpoint.ts) · [Key holder](../remote/format2/test-count-key-host.ts)

**Check the configured key before counting.** With the witnessed SVT1 returned by `prepareClosed`, run `await checkCountKey(pins, keyDigest, closed)`. A provisioning error discovered during `prepareTally` can leave the recorder’s request bound to the wrong digest even though the signer never granted a slot. [Enrollment helper](../remote/format2/recording.ts)

Call `retainedStore.prepareTally(head, ledger, guardians, { voting, canvass, witness, countSigner: endpoint.client })` and close the endpoint with `await endpoint.close()` when finished. Keep the original guardian mode, signer store and checkpoint on retries. The first saved `counts` request binds the choice of independent signer and its key digest. Switching to a plain callback or a different digest then fails, including when the tally is already complete. [Recorder adapter](../remote/format2/count-signer-adapter.ts)

The recorder asks the signer to confirm the current list of signed rows, even when empty, and each new append. The signer independently reads the close ledger, compares the exact rows with its saved results and checkpoints that progress. When the recorder replaces the rows with one complete batch, the signer confirms this change separately. The recorder needs that confirmation before requesting the final witness signature or returning a saved tally.

The [local signer pipe](../remote/format2/count-signer-pipe.ts) reuses an acknowledged list on one connection. The first observation sends the full request and all saved rows. After acknowledgment, the recorder checks the frozen election binding, request and every earlier row byte for byte. A matching command can refer to the hash of that observation and send only a statement, a new row or a compaction flag. The signer reconstructs the full input before the regular checks. The limits on row count and total size still apply to the reconstructed list.

A changed prefix reaches the signer in full. A refusal, completed compaction or reconnection discards the saved reference. An invalid or out-of-order reference ends the connection. [Session tests](../tests/count-signer-ack.ts) exercise a competing first row with the same last row, a changed request, rollback after compaction and exact retries. The durable ledger and signer checkpoint remain the sources for recovery.

| When work stops | Recovery in this rehearsal |
| --- | --- |
| The signer retained a signature but the recorder lost the reply | Repeat the same call. If the row is still missing, the signer can return its exact saved bytes without using the key again. |
| The recorder saved a row or batch but lost the signer’s confirmation | Reopen the original stores and repeat `prepareTally`. The signer can confirm the same progress again. A failed confirmation stops further work. |
| Both signer files still show only a grant | Keep signing and fence acknowledgment paused. Even a verified signature can disappear if the process stops before the result checkpoint commits. The grant alone cannot tell you whether the key ran. |
| The result checkpoint committed before a crash, but the local signer write did not | Reopening fails. Preserve both files and stop. The checkpoint digest cannot reconstruct the signed bytes. Do not roll back the checkpoint or sign again. [Crash test](../tests/test_count_signer_crash.ts) |
| The signer checkpoint is missing or still records separate rows after the batch was confirmed | Stop. Preserve the files. Even an exact copy of the signed batch cannot replace the current signer checkpoint. |
| The ledger lost an already confirmed row or reverted from the confirmed batch to separate rows | Stop and preserve all copies. The signer detects the rollback even when all row bytes survived compaction or the ledger serial stayed the same. |
| The signer store fell behind its checkpoint, or a nonempty older store lacks a record of confirmed progress | Preserve the original store and checkpoint for investigation. Creating replacements would discard evidence. |

If an append disappears **before** the signer records it, the loss still looks like a lost signing reply. Only the original signed bytes can be recovered this way. Once the signer records the append, it rejects a shorter list even if the recorder never received confirmation.

The test processes share an OS account and the same test key serves both canvass close and count roles. The digest identifies the key. A second signer instance with that key and a fresh checkpoint could have a different history. Keep one trusted signer and protect its latest checkpoint independently. A coordinated restore that also rolls back the checkpoint can hide prior work. [Deployment limits](spec/count-signer-fencing.md#evidence-and-limits)

### Hand off a frozen count

Use this rehearsal to change the recorder login once on the **original, reachable PostgreSQL primary** while voting stays frozen. Writer B reuses every contest row that writer A saved and the signer confirmed. This is a TypeScript test interface, unavailable in the organizer poll.

Check the [stopping point](spec/frozen-count-handoff.md#where-can-the-count-stop) before starting. At least one contest row must be confirmed and at least one must remain unsigned. The close ledger must still hold the rows separately at serial 16. An unconfirmed row, an outstanding signing grant or a pending ballot blocks the handoff. A single-contest election has no eligible stopping point.

Run from the repository root as an ordinary user with the [PostgreSQL prerequisites](hosting.md#reproduce-without-a-cloud-account). The last command creates and removes a disposable cluster.

```sh
make poll-cli hosted-install
node tests/test_frozen_count_custody.ts
node tests/test_frozen_decision.ts
node tests/test_frozen_evidence.ts
node tests/test_frozen_transfer.ts
./deploy/test-postgres.sh deploy/postgres/test-frozen-handoff.ts
```

The [PostgreSQL rehearsal](../deploy/postgres/test-frozen-handoff.ts) stops after two of three contest rows in an election with no ballots. It loses a reply after each of eight committed changes, reopens the stores each time, rejects the old writer and verifies the finished tally. A second case stops after one of two contest rows in a district election. It loses the reply to the database move and checks that the replacement ballot supersedes the original.

1. **Prepare before counting.** Provision a distinct successor login. Save the original [signer binding](#run-the-local-count-signer) and signer instance identity independently. Create an empty decision store once. Protect it and the latest signer checkpoint separately from the working stores.
2. **Stop dispatch.** Close the recorder and signer endpoint. Keep both writers stopped and exclude competing transfers and other writable copies. Confirm the identity of the original primary. Preserve all original files, including the cleanly closed retained prefix.
3. **Run the supervisor.** Call `await transferFrozenCount(scope, ports)` with the [original stores and trusted inputs](spec/frozen-count-handoff.md#what-establishes-authority). After a lost reply, reopen those stores and repeat with the same scope while the count is still stopped. The supervisor checks which changes committed.
4. **Resume only after success.** Start a fresh signer endpoint for B at generation 1. Reopen the guarded recorder as B with the original binding. Repeat `prepareTally` with the original guardian mode. It rechecks the confirmed rows and requests signatures starting at the first missing contest. Once B advances the count, use normal [count recovery](#recovering-the-count) for subsequent interruptions.

Keep the count paused if the primary is lost, a key operation is unresolved, the signer and checkpoint disagree or any required evidence is missing or inconsistent. Preserve the copies for investigation. Creating a new decision, signer or checkpoint could erase the only record of earlier work.

### Check a partial count after primary loss

Keep both writers and signing stopped. If the original signer and reservation journal already fenced A and the close ledger still names A, you can check how many contest signatures the surviving copies confirm. Never change a fence to make the check pass.

Use the original supervisor binding and signer identity, the exact opening SVA1 saved at provisioning and the latest independently protected signer checkpoint. Keep the five stopped SQLite copies in private files with no other links or outstanding journal, WAL or shared-memory files. Preserve the originals. If a sidecar exists, stop and investigate it. Removing it can hide a pending commit.

From the repository root with the test CLI built, run the [offline check](../scripts/check-retained-count.ts). The filenames below are examples. The command needs no primary, database login, transfer decision or signing key.

```sh
node scripts/check-retained-count.ts scope.txt opening.sva \
  prefix.sqlite reservation.sqlite close.sqlite signer.sqlite checkpoint.sqlite
```

Supply `scope.txt` from the independently kept supervisor record. Copying identifiers from the files under investigation would defeat the check. Use one value per line in this order, with a final LF and no labels, spaces or blank lines.

1. Definition pin
2. Election code
3. Frozen history size in decimal, from 1 to 256 with no leading zeros
4. Frozen history root
5. SHA-256 of the exact frozen SVA1 bytes
6. Reservation journal identifier
7. Close journal identifier
8. Count signing key digest
9. Original writer name
10. Signer instance identifier

All values except the size and writer name are 64 lowercase hexadecimal characters. The [stopped rehearsal](../tests/test_frozen_evidence.ts) sets the primary file aside and exercises this command on read-only copies. It checks that refusals leave the files untouched and print no report.

The check links the opening to the signed frozen history, compares the number of admissions with the reservation journal and replays the close, guardian evidence and exact signed contest rows. For two confirmed contests out of three it returns `{ confirmed: 2, total: 3, authority: "unknown" }`. A missing checkpoint, unresolved signing grant or disagreement stops the check.

If you have a recorder backup, compare a separate stopped copy with that same independent evidence.

- For **SQLite**, append `--candidate restored.sqlite` to the command above. Apply the same private file and sidecar rules to this copy.
- For **PostgreSQL**, point `SV_POLL_SOCKET` and `SV_POLL_DATABASE` at the isolated restored database and set `SV_POLL_USER` to the original tenant named in the supervisor record. Run [`node deploy/postgres/check-retained-count.ts`](../deploy/postgres/check-retained-count.ts) with the same seven files. The reader uses one repeatable-read, read-only transaction with row security. It needs no owner privileges or recorder function grants.

The [comparison](../scripts/compare-stopped-recorder.ts) requires the original binding, equal clocks and freeze, no pending reservation and the five exact journal pairs through the guardian responses. It replays each ballot and credential change and compares every checkpoint byte for byte with the retained chain. A missing intermediate copy stops the check even when the final root matches.

A successful comparison adds `"candidate":"matched"` to the report. Authority remains `"unknown"`. Neither comparison changes the evidence, recorder rows, roles or fences. A failure prints no report. Keep the originals and investigate any discrepancy.

This result cannot establish which database login controls the election, reconstruct the missing recorder slots or detect a coordinated rollback of every copy. It supplies no handoff approval. Keep the count paused until the original primary, writer access, independent transfer decision and current evidence can all be checked under the [handoff procedure](#hand-off-a-frozen-count).

### Check a replacement after a lost move reply

After the close ledger changes to B, the original database may still name A
or it may already name B. **Keep both writers and the signer stopped.** The
earlier inventory covers the pause before rebinding. For this later point,
the [replacement rehearsal](../deploy/postgres/test-retained-count.ts) runs
both outcomes with four admissions and one of two contest rows signed.

Run `./deploy/test-postgres.sh deploy/postgres/test-retained-count.ts` with
the test binaries built and `PG_BINDIR` set as in the PostgreSQL tests. It
creates a disposable, socket-only local cluster. Only the fixture owner
changes database access. Do not run the fixture against a poll.

The [supervisor preflight](../deploy/postgres/frozen-recovery.ts) takes
the original transfer scope and durable decision, the independently kept
names and PostgreSQL object IDs of the original and replacement databases,
and fresh custody, signer and retained-history readers. Its separate
`isolated` callback must confirm continuing isolation of the original storage
for **each** login. The fixture simulates this outside confirmation.
PostgreSQL must also deny new connections to the original and deny both
writers access to the replacement. Existing sessions or prepared transactions
on either site stop the check.

The candidate must be an A-owned backup on the same cluster, with the same
owner and role IDs. Reservation custody and the original signer must still
fence A, and the close ledger must name B. The check replays the admissions,
close and partial count and compares the exact storage commitment under the
original site identity with the earlier decision. It checks both sites and
fresh copies again after replay. Disagreement or unavailable evidence stops
the check.

The read-only preflight returns a site-specific proposal digest with
`authority: "unknown"`. The same test also runs `reconstructFrozenReplacement`
on a stopped candidate with its election, histories and freeze marker intact.
Before the move the fixture keeps a private copy of every reservation’s position,
payload, credential and witness note in memory. The final history and the
reservation journal alone cannot recover all those bytes.

For either outcome of the move, the test removes all four slots and five
complete journal stages. One transaction inserts missing slots from the
private copy and missing stages from the acknowledged close ledger. It
never overwrites an existing row. Lean replays the restored admissions,
close and partial count before commit. The supervisor checks the original
decision, signer and isolation again, then compares a fresh read with the
intact candidate’s proposal in the test. A missing reservation, conflicting
row or unresolved grant leaves the candidate unchanged. The one signed
contest stays in signer custody and the ledger until a complete batch exists.

Both writer logins stay blocked. Neither check can grant access, transfer
ownership, promote the signer or resume counting.
A permanent external fence, independent approval of this replacement and a
checked installation procedure are still required. A catalog snapshot
cannot establish that another copy will stay offline.

### Authority and signing limits

The authority must authenticate writers and protect the journal independently of the primary. A copied journal retains its identifier. Its checksum detects damage, but only independent evidence can reveal a consistent rollback of all the stores. There is no automatic recovery from primary loss. The current recording adapters check the binding under lock. An operator with direct database or file access can bypass application checks. Checking a callback before dispatch cannot revoke an independent signer's keys or cancel an operation already in flight.

The guarded rehearsal requires the retained view and the original ledger for `prepareTally`. Both guarded stores refuse ordinary `finalize` with `custody-unsupported`. A successful freeze alone grants no permission to decrypt. The supervisor checks the voting and canvass signers and [both checkpoint signers](#recovering-a-partly-signed-checkpoint). The optional local count signer has its own writer and freeze checks. The [admission signer](#resume-an-admission-signature) protects ballot and key replacement notes in the supervised poll. Opening and ordinary recorder callbacks have no such recovery guarantee. Keep the poll paused if custody or the latest signed history is uncertain.
