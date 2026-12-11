# Live checkpoints and a controlled writer handoff

**For the current Format 2 poll**, use the organizer guide to [restart the voter site during voting](organizer.md#restart-the-voter-site-during-a-poll) or [recover the signed record after closing](organizer.md#recover-the-signed-record-after-closing). A supervised restart keeps the temporary signing devices alive. PostgreSQL replay after shutdown requires a completed tally, the saved election pins and the matching `prefix.sqlite` file.

The [Format 2 writer handoff](hosting.md#format-2-writer-handoff) changes the writer login inside a single live PostgreSQL database. It requires the original primary to remain available.

After storage loss, [compare stopped copies](hosting.md#compare-stopped-copies) before investigating custody and pending signatures. Keep admissions paused even when the copies agree.

For the **Format 2 custody rehearsal**, see [independent reservation journal](#independent-reservation-journal), [recovering an interrupted freeze](#recovering-an-interrupted-freeze), [the voting signature rehearsal](#voting-signature-rehearsal) and [handing off a frozen count](#hand-off-a-frozen-count). These tests cover a recording store that was explicitly bound to a separate authority when it was created. The organizer poll does not use this binding.

The following sections describe a separate **Format 1 library regression test**. Its central question is whether a voter who retries an accepted ballot after a database change gets the **same signed receipt**. The [handoff rehearsal](../deploy/postgres/test-recovery.ts) preserves a contiguous prefix of encrypted returns, including superseded revisions, and checks that the original deadline survives the switch. The Format 1 HTTP listener and operator commands have been retired. The tests call the libraries directly.

## Run the rehearsal

Use the [local PostgreSQL prerequisites](hosting.md#reproduce-without-a-cloud-account) and run as an ordinary user. `make hosted-test` includes the storage and handoff tests. To run just the relevant PostgreSQL cases from a checkout with the pinned Lean toolchain and Node installed, use

```sh
make reference-cli hosted-install
./deploy/test-postgres.sh deploy/postgres/test-recovery.ts
./deploy/test-postgres.sh specs/mbt/handoff.ts
./deploy/test-postgres.sh deploy/postgres/test.ts
```

The [test harness](../deploy/test-postgres.sh) creates a disposable cluster for each invocation. It uses a private Unix socket and takes no database URL. Set `PG_BINDIR` to the directory containing `initdb` and `pg_ctl` if `pg_config` cannot find them. The handoff test uses separate databases in one cluster, synthetic voters and an in-memory archive. It exercises no cloud service.

| Test | What it checks |
| --- | --- |
| [Writer handoff](../deploy/postgres/test-recovery.ts) | Lost confirmation, interrupted upload, a conflicting archive, witness rollback, competing replacements, exact receipt retry and the final witness signatures. |
| [Model replay](../specs/mbt/handoff.ts) | A lost commit between the two halves of a stop, a worker trying to retain another row, a repeated stop and a slower replacement clock. It compares the outcomes with scenarios from the [Quint model](../specs/handoff.qnt). |
| [Frozen board recovery](../deploy/postgres/test.ts) | Database privileges, a race at the cutoff and byte-for-byte reconstruction of a frozen board without a live ballot database. |
| [Operator ceremony](../tests/test_ceremony.ts) | Separate role files, witness signatures, threshold decryption and recount of the published record. This test runs under `make reference-test`. |

## Database roles in the rehearsal

The harness uses `sv_owner` for setup and privileged transitions. It installs the [ballot schema](../deploy/postgres/001_intake.sql) and [grants](../deploy/postgres/grants.sql) in the primary and each candidate, and the [authority schema](../deploy/postgres/authority.sql) and [grants](../deploy/postgres/authority-grants.sql) in the authority database. These are the restricted login pairs for a bound poll.

| Operation | Ballot login | Authority login |
| --- | --- | --- |
| Direct intake calls | `sv_in` | `sv_gate_in` |
| Archive retention and confirmation | `sv_archive` | `sv_gate_archive` |
| Freeze and frozen export | `sv_close` | `sv_gate_in` |
| Witness observation | None | `sv_gate_observer` |

The [intake library](../deploy/postgres/intake.ts) checks the pinned configuration and reconstructs the sorted public roll before `provision` binds the primary to the SHA-256 digest of a fresh 32-byte writer token. The [coordinator](../deploy/postgres/recovery.ts) initializes the authority with `initializeGate`. A bound poll rejects a missing or mismatched writer gate. Other storage tests can use unbound polls.

## What has to survive

- **Election operators** retain the authenticated pin, configuration and sorted public roll independently of the ballot database.
- **The archive** keeps a protected version of each exact signed cast row in slot order. The version and the row hash both matter. Signing the same return again can produce different bytes.
- **The authority** records the current writer binding and instance, generation, retained count, hash chain, handoff history and at most one outstanding signed row per election. That row contains the whole encrypted return. The observer can read hashes and versions and needs separate archive access to inspect the rows.
- **Four witnesses** each keep a signing key and a durable record of the last prefix they signed. A certificate needs three distinct pinned witness signatures on the same statement.

For a new slot, `retainNext` checks the reserved ballot and offers the signed row to the authority before conditionally creating the archive object. It reads back the stored version and bytes, verifies the receipt, then records the version and hash in the authority before confirming the receipt in the primary. Retrying a lost response reuses the original signed row.

`writerGate` holds a shared authority lock while checking the primary’s count and chain head before and after a protected operation. A worker may confirm the one row the primary still lacks if its existing prefix matches the authority’s previous head. Other callers in that state release the lock and retry after 10, 30 and 90 milliseconds. Other disagreements fail immediately. An unavailable authority blocks confirmation.

## Take a checkpoint

The [checkpoint functions](../deploy/postgres/recovery.ts) separate four responsibilities.

1. An observer calls `challenge` and keeps the original request. A live request names a specific prefix and carries a fresh nonce. New rows may arrive during inspection.
2. Each witness calls `attest` with its own key, the request, the authority observer connection and an archive reader. It reconstructs the board through the requested slot count, checks the version chain and compares the board with its previous signed prefix.
3. The collector calls `certify` with the request and matching attestations. The test rejects a set of two signatures and a set of three with a repeated signer.
4. A verifier calls `verifyCheckpoint` with the trusted configuration, original request and certificate. This checks the signatures against that request. It cannot establish that an old certificate describes the latest state. Independent observers must compare their evidence to detect omissions or forks.

### Signed bytes

The initial chain head is SHA-256 of the raw 32-byte pin. Each row replaces it with SHA-256 over the preceding 32-byte head, zero-based slot encoded as an unsigned 64-bit big-endian integer, SHA-256 of the exact row bytes including the LF, then SHA-256 of the UTF-8 version identifier. Every digest inside the hash is binary.

```text
request     = ["sv-live-1", pin, generation, phase, retained, head, nonce, successor]
statement   = [request, proposedClose, boardHash, turnout]
attestation = [statement, [witnessIndex, signature]]
certificate = [statement, [[witnessIndex, signature], ...]]
```

All numbers in these arrays are canonical decimal strings. Hashes, 32-byte nonces and signatures use lowercase hex. A `live` request has a fresh observer nonce and an empty successor. A `handoff` binds the authority's one-use nonce, the stopped generation, its exact settled prefix and the next writer's public binding. An attestation signs SHA-256 of the UTF-8 domain `SafeVote/live-1`, a single zero byte and compact UTF-8 JSON of the statement, using RSA-PSS SHA-256 with 32-byte salt over that digest. The board hash includes the header, sorted key rows and each cast row with LF endings. Lean verifies the election transcript and computes the proposed close. The TypeScript layer checks the chain, quorum and handoff. A live certificate gives no authorization to close or decrypt.

## Witness continuity through close

The [shared signer](../remote/witness-state.ts) takes one exclusive lock for both live observations and terminal signatures. It checks the saved statement and signature in `KEY.prefix`. An unsigned cursor, an invalid signature, a shorter history or a different prefix stops signing. At close, the [witness operation](../remote/operations.ts) checks the earlier prefix against the same private board snapshot that Lean inspects. The hash covers the header, all eligible key rows and the previously acknowledged cast rows. It catches even a different valid receipt signature that leaves the logical close digest unchanged.

A valid extension can close. The signer persists `KEY.close` before releasing its signature, permits a repeat for that digest and refuses further live endorsements. The exclusive lock and synchronized writes cannot prevent a privileged operator from rolling back the entire directory. A leftover lock requires an independent check of custody and the last signed state.

## Change writers while voting is open

The [recovery library](../deploy/postgres/recovery.ts) implements this sequence with a trusted coordinator. The source must still be reachable. The original election pin and cutoff stay fixed.

1. **Drain outstanding work.** The test creates a fresh successor token and passes its public binding to the old side. The authority refuses a reused binding. Unprotected reservations block retirement.
2. **Stop the old writer.** `halt` locks the authority, checks the exact source instance and verifies its retained prefix against the authority. It commits retirement in the primary before committing the authority fence. A pending slot can remain only if it matches the authority’s signed intent. A frozen primary cannot hand off to an open replacement.
3. **Finish any outstanding write.** `settle` completes the exact signed intent, if present. A conflicting object or uncertain read stops progress. The witnesses then check the entire stopped history, including absence of a next slot. The handoff certificate binds the stopped generation, settled prefix, one-use challenge and successor binding. A live certificate cannot authorize promotion.
4. **Reconstruct a disabled candidate.** `stagePromotion` verifies the certificate, roll and archive. It rebuilds admissions, revision indices, times and exact receipts in one target transaction. Only after that commit can the authority consume the challenge and bind one candidate instance to the next generation. The test races two candidates using the same token.
5. **Enable the winner.** `finishPromotion` checks the transition, winning instance, roll, row hashes, version chain and indexed fields before activating the target. The test retries the original ballot, compares the full signed receipt, checks that a spent status nonce remains spent and accepts another revision. The nonce check exercises the database’s replay protection. Direct lookup trusts its caller and does not authenticate a voter.

For an election already frozen, [`recoverBoard`](../deploy/postgres/intake.ts) reconstructs the board from the authenticated configuration, roll, archive and independently retained freeze summary. It rejects an unexpected next slot and compares the resulting election pin, admission count, turnout, proposed close and board hash. The proposed close still needs witness signatures.

## Independent reservation journal

In Format 2, two copies of the same signed history can disagree about an unfinished ballot or whether voting has stopped. The [reservation journal](../remote/format2/reservation-custody.ts) holds the election pins, active writer, prior writers, last acknowledged size and root, freeze phase and any exact pending request. The credential and payload are separate byte strings. Treat this as private voting material.

The [SQLite adapter](../remote/format2/sqlite-custody.ts) changes the journal in a transaction only if the entire previous state still matches. An explicit fence stops the old writer. While the freeze phase is `open`, the authority can accept a fresh writer identity with the same head and pending bytes. The ordinary `promote` action refuses a writer change from the first freeze intent onward. A missing journal, an interrupted write that left unmatched copies or a missing pending request stops intake. A recovered copy cannot authorize its own promotion.

The [Quint replay](../specs/mbt/reservation-journal.ts) checks the journal with a simulated primary and witness. The [PostgreSQL test](../deploy/postgres/test-custody.ts) saves the outstanding request before the primary reservation commits, loses the primary and tests a backup taken in the same second. Its signed head and clock match. The journal still refuses the backup.

### Guarded intake rehearsal

The [recording coordinator](../remote/format2/coordinator.ts) accepts an optional writer and journal. The [SQLite](../tests/test_custody_dispatch.ts) and [PostgreSQL](../deploy/postgres/test-custody-dispatch.ts) integration tests pass that binding directly to the recording store. PostgreSQL also checks the connected login. Scheduled polls require the retained clock. Run `make retention-test` for SQLite and `make hosted-format2-test` for both.

1. Save the exact reservation in the separate journal while the primary reservation is still uncommitted. If the primary transaction fails, the mismatch pauses intake.
2. Read back the committed slot. Compare the writer, pins, prior head and exact request before asking a witness to sign. Check them again when the reply arrives and at commit.
3. Verify in Lean that the signed extension includes the reserved request. Commit it in the primary, acknowledge it in the journal, then release the result. While intake remains open, a lost reply after a durable acknowledgement allows an exact retry. A missing acknowledgement leaves intake paused.

The [process interruption test](../tests/test_custody_crash.ts) stops a journal writer immediately before commit and immediately after commit, before the reply. It reopens the file to check which version survived.

### Guarded restarts

Each new primary stores either `ordinary` or the independent journal’s random 32-byte identifier. Guarded setup requires a fresh journal with the same writer, verified opening and election pins. The recorder checks the identifier at open and under the primary lock. It compares the current writer, head and pending request with the journal before resuming. A different journal for the same election fails even when its contents otherwise match.

The [SQLite](../tests/test_custody_restart.ts) and [PostgreSQL](../deploy/postgres/test-custody-restart.ts) tests reopen empty, pending and acknowledged elections. They also exercise omitted and substituted bindings. The ordinary PostgreSQL `transferWriter` operation refuses a guarded source. The [frozen count rehearsal](#hand-off-a-frozen-count) uses a separate supervisor.

**Journal compatibility.** The independent SQLite reservation journal requires `user_version = 4`. It records the original close ledger identifier and the digest of the exact frozen history. Version 3 could record a freeze but could not identify its close ledger. The [compatibility tests](../tests/test_custody_identity.ts) and [journal tests](../tests/test_sqlite_custody.ts) reject older versions and malformed schemas. The primary and retained prefix have separate schemas. Preserve the original files for [offline comparison](hosting.md#compare-stopped-copies). There is no automatic migration. Use fresh stores and a new test election for the rehearsal.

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

The [dispatch test](../tests/test_close_dispatch.ts) uses a voting signer and two SQLite journals with **a test double for the primary database**. It interrupts a commit and reopens both journals. The [process interruption test](../tests/test_recorder_signature_crash.ts) runs the SQLite recorder and checks its write-ahead log through three forced exits. The crash test stops at the **unsigned canvass statement**. The dispatch test also checks the signed canvass and its witness.

The rehearsal starts after the reservation authority has acknowledged the freeze. The [SQLite close ledger](../remote/format2/sqlite-close-custody.ts) has its own identifier and records the reservation journal’s identifier, the election pins, active writer and frozen head. The close ledger requires schema version 4. It refuses earlier files, including version 3, which stored only complete counts. Start a fresh rehearsal instead of replacing a ledger for an existing election. The separate reservation journal uses version 4. On restart the recorder checks both journal identifiers, the pins, frozen size and root, and the SHA-256 digest of the exact supplied history against its stored binding. Reopening a missing database fails. Creating a fresh one cannot establish what the earlier primary committed.

The [shared finalizer](../remote/format2/finalize.ts) verifies the supplied history against the pins and expected head. It reconstructs up to seven requests in order. Each binds the election, frozen size and root, guardian mode, stage and exact input bytes.

1. The `freeze` stage binds the complete frozen history to the chosen mode, `rehearsal` or `external`. Its response is the single byte `0x01`. This step needs no signer and cannot freeze an open poll.
2. The `voting` stage uses the voting close statement derived by Lean. Only that statement goes to the signer. The [dispatcher](../remote/format2/close-dispatch.ts) checks the active writer and exact request before the call and again when the reply arrives. The signer and Lean run outside the primary transaction. Lean verifies the signed entry and body against the frozen history and derives the next statement.
3. The `canvass` signer receives the statement derived from the winning voting entry. If another caller retained a different valid canvass row first, Lean rechecks that winner and derives the checkpoint from it.
4. The `close-witness` signer receives the checkpoint covering both winning entries. Lean checks the returned note against the frozen history and those two rows. Only after the recorder and ledger acknowledge the witness response does the caller receive the closed record (`SVT1`).
5. The ledger binds the `guardians` request to that exact closed record, including its witness note. The external guardian callback receives the encrypted products, number counted and canvass root. Lean checks the returned opening proofs and derives the count statements. In rehearsal mode it generates the statements from public test material and compares them on replay.
6. The `counts` request contains the ordered statements. Each signer receives one statement. The dispatcher checks the writer and the entire request before and after every callback. Lean verifies each growing prefix before the ledger commits the new signed row. It then checks the entire batch for complete contest coverage before the primary records it.
7. The `count-witness` signer receives the checkpoint for that winning batch. Lean checks the final note and tally. The dispatcher reads back the ledger acknowledgment before returning the result.

For each stage the ledger saves the request before issuing it. The first verified response retained there wins. A concurrent caller that gets a different winner must verify that winner and use its result. The dispatcher inserts the winning pair in the primary, then reads the committed pair in a **new transaction** before acknowledging it in the ledger. Only then may the next stage start or its result be returned.

If the request survives but no winner has been saved, only that request may retry. The voting signer may be called again. To test what happens **after a winner is saved**, the SQLite test signs once and then terminates three successive child processes with `SIGKILL`. Each child reopens all four stores without signing keys. Termination prevents normal cleanup.

| When the child stops | What survives and how the next process proceeds |
| --- | --- |
| After inserting the voting row, before the primary commit | SQLite rolls back the insert. The ledger still holds the winner. Reverify it and insert the same pair without signing again. |
| After the primary commit, before the ledger acknowledgement | The primary contains the exact winning pair. Reverify it, reread the committed bytes and acknowledge them without inserting a second row. |
| After the ledger acknowledgement, before returning the statement | Both copies agree. Replay returns the same unsigned canvass statement without changing either copy. |

The [rollback test](../tests/test_recorder_close.ts) restores an earlier primary that lacks the acknowledged voting row. Replay stops and leaves the row missing. These checks exercise process termination with the files intact. They do not establish recovery after a disk failure or loss of one of the independent journals.

Replay also stops if the primary contains an unchosen or conflicting response, the mode changes, the writer is fenced or the frozen head differs. The [bounded model](../specs/guarded-close.qnt) explores interruption and competing replies under an independently preserved authority. The [ledger tests](../tests/test_close_custody.ts) compare all 22 ledger states with all 128 subsets of the seven primary rows. The [canvass model](../specs/README.md#releasing-a-verified-close) follows the winning rows through witness acknowledgment.

The [SQLite race test](../tests/test_recorder_close_race.ts) starts two live callers. Both derive the same canvass statement from the winning signed entry. In a separate run, a database trigger changes an inserted row. Reading the row back catches the change before commit. A retry uses the independently retained winner.

### Connecting the recorder to the close ledger

The [SQLite recorder](../tests/test_guarded_canvass.ts) and [PostgreSQL recorder](../deploy/postgres/test-guarded-canvass.ts) use the same [close procedure](../remote/format2/recorder-close.ts). Both write the close and count to the election’s own journal. The operator keeps three other records independently of the primary database.

| Record | What must survive |
| --- | --- |
| Retained prefix | The exact frozen history and the highest observed clock reading for a scheduled poll |
| Reservation authority | The current writer, acknowledged freeze, identity of the original close ledger and hash of the frozen history |
| Close ledger | The exact request, chosen signed bytes and acknowledgment for each stage |

Start with a guarded recorder wrapped in `withRetention`. Finish `freeze(head)` explicitly. Once acknowledged, create a [close ledger](../remote/format2/sqlite-close-custody.ts) against that authority. Keep the original ledger for every retry.

1. Call `bindClose(head, ledger)`. The authority records its choice first. The recorder commits the same ledger ID and history digest. A fresh transaction checks the binding before the authority acknowledges it. If a write was interrupted, repeat this call with the **same ledger**.
2. To inspect the unsigned canvass statement first, call `prepareCanvass(head, ledger, mode, voting)` with the expected guardian mode and voting signer. Lean authenticates the frozen history outside the transaction. Under the writer lock the recorder checks both freeze markers, the exact history, the empty pending slot and both ledger identities. For a scheduled election the two retained clock readings must agree and reach cutoff. No fresh time sample is taken.
3. Call `prepareClosed(head, ledger, mode, { voting, canvass, witness })` to obtain the **witnessed closed record**. This call can start directly after binding or resume from the voting signature. After a lost reply, repeat the same call. A verified winner already in custody can be installed in the primary without another signing call. An acknowledged pair missing from the primary stops recovery.
4. To obtain the **verified tally**, call `prepareTally(head, ledger, guardians, ops)` on the retained recorder. Supply either the external guardian callback or the explicit value `"rehearsal"`. Keep the same mode for every retry. The call can start directly after binding and returns both the closed record and the tally.

The [shared rehearsal](../tests/guarded-canvass.ts) runs on [SQLite](../tests/test_guarded_canvass.ts) and [PostgreSQL](../deploy/postgres/test-guarded-canvass.ts). Both databases run all seven stages for a single contest with zero turnout. The tests exercise competing canvass and count signatures, an external guardian response with empty groups and a restart after interrupted writes. Ordinary replay must refuse even when all seven rows are present and only the independent acknowledgment is missing. If an earlier row changes while the witness response is being installed, the transaction rolls back. A restart uses the independently saved response. The dispatcher reads back the final acknowledgment itself before releasing the closed bytes.

If a restored database has the same ballots but predates the acknowledged binding, even an explicit retry of `bindClose` must stop. The [binding model](../specs/README.md#binding-one-close-ledger) checks this case. The [SQLite crash test](../tests/test_close_binding_crash.ts) stops the writer after intent, on either side of primary commit and after acknowledgment. Every restart refuses a substitute ledger. Preserve the files for investigation. A replacement ledger cannot establish the original choice.

New SQLite recorder databases use schema version 2. Version 1 supports its earlier operations but cannot bind a close ledger. PostgreSQL needs the [current writer grants](../deploy/postgres/README.md#prepare-a-guarded-canvass). The organizer's ordinary poll does not opt into this procedure.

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

| When work stops | Recovery in this rehearsal |
| --- | --- |
| The signer retained a signature but the recorder lost the reply | Repeat the same call. If the row is still missing, the signer can return its exact saved bytes without using the key again. |
| The recorder saved a row or batch but lost the signer’s confirmation | Reopen the original stores and repeat `prepareTally`. The signer can confirm the same progress again. A failed confirmation stops further work. |
| The signer granted a slot but never retained its result | Keep signing and fence acknowledgment paused. A crash immediately before key use looks like a crash immediately after it. Generating a new randomized signature cannot resolve the uncertainty. |
| The ledger lost an already confirmed row or reverted from the confirmed batch to separate rows | Stop and preserve all copies. The signer detects the rollback even when all row bytes survived compaction or the ledger serial stayed the same. |
| The signer store fell behind its checkpoint, or a nonempty older store lacks a record of confirmed progress | Preserve the original store and checkpoint for investigation. Creating replacements would discard evidence. |

If an append disappears **before** the signer records it, the loss still looks like a lost signing reply. Only the original signed bytes can be recovered this way. Once the signer records the append, it rejects a shorter list even if the recorder never received confirmation.

The test processes share an OS account and the same test key serves both canvass close and count roles. The digest identifies the key. A second signer instance with that key and a fresh checkpoint could have a different history. Keep one trusted signer and protect its latest checkpoint independently. A coordinated restore that also rolls back the checkpoint can hide prior work. [Deployment limits](spec/count-signer-fencing.md#evidence-and-limits)

### Hand off a frozen count

Use this rehearsal to change the recorder login on the **original, reachable PostgreSQL primary** while voting stays frozen. Writer A has saved two of three contest rows and the local signer has confirmed both. The key holder has yet to grant the third signing slot. Writer B can finish the count without signing the first two rows again. This is a TypeScript test interface, unavailable in the organizer poll.

Run from the repository root as an ordinary user with the [PostgreSQL prerequisites](hosting.md#reproduce-without-a-cloud-account). The last command creates and removes a disposable cluster.

```sh
make poll-cli hosted-install
node tests/test_frozen_count_custody.ts
node tests/test_frozen_decision.ts
node tests/test_frozen_evidence.ts
./deploy/test-postgres.sh deploy/postgres/test-frozen-handoff.ts
```

The [PostgreSQL rehearsal](../deploy/postgres/test-frozen-handoff.ts) loses a reply after each of eight committed changes. It reopens the stores each time, rejects the old writer and verifies the finished tally for a three-contest election with no ballots.

1. **Prepare before counting.** Provision a distinct successor login. Save the original [signer binding](#run-the-local-count-signer) and signer instance identity independently. Create an empty decision store once. Protect it and the latest signer checkpoint separately from the working stores.
2. **Stop dispatch.** Close the recorder and signer endpoint. Keep both writers stopped and exclude competing transfers and other writable copies. Confirm the identity of the original primary. Preserve all original files, including the cleanly closed retained prefix.
3. **Run the supervisor.** Call `await transferFrozenCount(scope, ports)` with the [original stores and trusted inputs](spec/frozen-count-handoff.md#what-establishes-authority). After a lost reply, reopen those stores and repeat with the same scope while the count is still stopped. The supervisor checks which changes committed.
4. **Resume only after success.** Start a fresh signer endpoint for B at generation 1. Reopen the guarded recorder as B with the original binding. Repeat `prepareTally` with the original guardian mode. Once B advances the count, use normal [count recovery](#recovering-the-count) for subsequent interruptions.

Keep the count paused if the primary is lost, a key operation is unresolved, the signer and checkpoint disagree or any required evidence is missing or inconsistent. Preserve the copies for investigation. Creating a new decision, signer or checkpoint could erase the only record of earlier work.

### Authority and signing limits

The authority must authenticate writers and protect the journal independently of the primary. A copied journal retains its identifier. Its checksum detects damage, but only independent evidence can reveal a consistent rollback of all the stores. There is no automatic recovery from primary loss. The current recording adapters check the binding under lock. An operator with direct database or file access can bypass application checks. Checking a callback before dispatch cannot revoke an independent signer's keys or cancel an operation already in flight.

The guarded rehearsal requires the retained view and the original ledger for `prepareTally`. Both guarded stores refuse ordinary `finalize` with `custody-unsupported`. A successful freeze alone grants no permission to decrypt. The local count signer enforces the writer and freeze binding for count rows. Other key holders need their own enforcement across restarts. Keep the poll paused if custody or the latest signed history is uncertain.

## Stop conditions and remaining work

The following conditions apply to the Format 1 writer handoff rehearsal described above.

- **Interrupted stop.** If the primary commits retirement and the authority commit fails, the primary stays disabled. A worker cannot advance retention past the retired source. Retrying the same `halt` can complete the fence. A committed stop has no automatic timeout.
- **Interrupted promotion.** A failed candidate stays disabled. After the authority claims one instance, only that instance can finish. Missing authority state, an unreachable source, a lost winning instance or a contradictory archive require separate incident handling.
- **Cutoff.** A database that has observed the deadline during preflight, reservation or freeze stops taking new reservations even if its clock moves backward. Exact retries remain possible. `halt` carries that decision into `sv_guard.writer.ended`, and `finishPromotion` applies it atomically with activation. A fast clock can end voting early. The witnessed prefix alone cannot recover a cutoff decision lost before handoff.
- **Unconfirmed returns.** A reservation lost before the authority has the signed row can disappear in a primary disaster. No signed success was released for it. The rehearsal cannot recover missing encrypted submissions.
- **Trust and proof boundary.** The model assumes one trusted primary per binding, durable independent authority state, uncompromised application paths and independently held witness state, plus an archive that keeps its retained versions. Lean checks election evidence. The TypeScript coordinator, PostgreSQL transactions, archive retention and key custody remain outside those proofs. The [assurance notes](assurance.md) distinguish model results from runtime tests. The local rehearsal establishes neither independent administration nor regional failover performance.
