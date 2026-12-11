# Live checkpoints and a controlled writer handoff

**For the current Format 2 poll**, use the organizer guide to [restart the voter site during voting](organizer.md#restart-the-voter-site-during-a-poll) or [recover the signed record after closing](organizer.md#recover-the-signed-record-after-closing). A supervised restart keeps the temporary signing devices alive. PostgreSQL replay after shutdown requires a completed tally, the saved election pins and the matching `prefix.sqlite` file.

The [Format 2 writer handoff](hosting.md#format-2-writer-handoff) changes the writer login inside a single live PostgreSQL database. It requires the original primary to remain available.

After storage loss, [compare stopped copies](hosting.md#compare-stopped-copies) before investigating custody and pending signatures. Keep admissions paused even when the copies agree.

This page describes a separate **Format 1 library regression test**. Its central question is whether a voter who retries an accepted ballot after a database change gets the **same signed receipt**. The [handoff rehearsal](../deploy/postgres/test-recovery.ts) preserves a contiguous prefix of encrypted returns, including superseded revisions, and checks that the original deadline survives the switch. The Format 1 HTTP listener and operator commands have been retired. The tests call the libraries directly.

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

Two copies of the same signed history can disagree about an unfinished ballot. The [reservation journal](../remote/format2/reservation-custody.ts) holds the election pins, active writer, prior writers, last acknowledged size and root, and the exact pending request. The credential and payload are separate byte strings. Treat this as private voting material.

The [SQLite adapter](../remote/format2/sqlite-custody.ts) changes the journal in a transaction only if the entire previous state still matches. An explicit fence stops the old writer. A new writer must have a fresh identity and present the same head and pending bytes. A missing journal, an interrupted write that left unmatched copies or a missing pending request stops intake. A recovered copy cannot authorize its own promotion.

The [Quint replay](../specs/mbt/reservation-journal.ts) checks the journal with a simulated primary and witness. The [PostgreSQL test](../deploy/postgres/test-custody.ts) saves the outstanding request before the primary reservation commits, loses the primary and tests a backup taken in the same second. Its signed head and clock match. The journal still refuses the backup.

This rehearsal assumes an independently protected journal. Its checksum detects damage. A coherent rollback of the journal before a fresh process opens it requires independent evidence to detect. The authority must authenticate writers and control access to signing keys. A verified extension must include the exact reserved request before acknowledgement. The standard poll has no automatic recovery from loss of the primary.

### Guarded intake rehearsal

The [recording coordinator](../remote/format2/coordinator.ts) accepts an optional writer and journal. The [SQLite](../tests/test_custody_dispatch.ts) and [PostgreSQL](../deploy/postgres/test-custody-dispatch.ts) integration tests pass that binding directly to the recording store. PostgreSQL also checks the connected login. Scheduled polls require the retained clock. Run `make retention-test` for SQLite and `make hosted-format2-test` for both.

1. Save the intent in the separate journal while the primary reservation is still uncommitted. If the primary transaction fails, the mismatch pauses intake.
2. Read back the committed slot. Compare the writer, pins, prior head and exact request before asking a witness to sign. Check them again when the reply arrives and at commit.
3. Verify the signed extension in Lean. Commit it in the primary, acknowledge it in the journal, then release the result. A lost reply after a durable acknowledgement allows an exact retry. A missing acknowledgement leaves intake paused.

The [process interruption test](../tests/test_custody_crash.ts) stops a journal writer immediately before commit and immediately after commit, before the reply. It reopens the file to check which version survived.

Only the integration tests opt in. The guarded path refuses freeze and finalization. A check before invoking a callback cannot fence an independent signer or stop a transaction already in flight. Deployment requires durable enforcement by the poll, database and signers, including during close. Keep the poll paused if the authority or the latest signed history is unavailable.

### Guarded restarts

Each new primary stores either `ordinary` or the independent journal’s random 32-byte identifier. Guarded setup requires a fresh journal with the same writer, verified opening and election pins. The recorder checks the identifier at open and under the primary lock. It compares the current writer, head and pending request with the journal before resuming. A different journal for the same election fails even when its contents otherwise match.

The [SQLite](../tests/test_custody_restart.ts) and [PostgreSQL](../deploy/postgres/test-custody-restart.ts) tests reopen empty, pending and acknowledged elections. They also exercise omitted and substituted bindings. The PostgreSQL transfer command refuses a guarded source until a coordinated handoff exists.

**Existing rehearsal databases need attention.** The writer refuses unmarked schemas and the journal refuses its earlier file format. Preserve the original files for [offline comparison](hosting.md#compare-stopped-copies). There is no automatic migration. Create a fresh test election and fresh stores to run the new rehearsal. A copied journal keeps its identifier, so its identity alone cannot prove freshness. These checks protect the current recording adapters. Direct SQL can still reserve and complete work outside the coordinator. An independent signer must enforce the custody decision before relying on it in a deployment.

## Stop conditions and remaining work

- **Interrupted stop.** If the primary commits retirement and the authority commit fails, the primary stays disabled. A worker cannot advance retention past the retired source. Retrying the same `halt` can complete the fence. A committed stop has no automatic timeout.
- **Interrupted promotion.** A failed candidate stays disabled. After the authority claims one instance, only that instance can finish. Missing authority state, an unreachable source, a lost winning instance or a contradictory archive require separate incident handling.
- **Cutoff.** A database that has observed the deadline during preflight, reservation or freeze stops taking new reservations even if its clock moves backward. Exact retries remain possible. `halt` carries that decision into `sv_guard.writer.ended`, and `finishPromotion` applies it atomically with activation. A fast clock can end voting early. The witnessed prefix alone cannot recover a cutoff decision lost before handoff.
- **Unconfirmed returns.** A reservation lost before the authority has the signed row can disappear in a primary disaster. No signed success was released for it. The rehearsal cannot recover missing encrypted submissions.
- **Trust and proof boundary.** The model assumes one trusted primary per binding, durable independent authority state, uncompromised application paths and independently held witness state, plus an archive that keeps its retained versions. Lean checks election evidence. The TypeScript coordinator, PostgreSQL transactions, archive retention and key custody remain outside those proofs. The [assurance notes](assurance.md) distinguish model results from runtime tests. The local rehearsal establishes neither independent administration nor regional failover performance.
