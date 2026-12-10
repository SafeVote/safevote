# Live checkpoints and a controlled writer handoff

A voter who already has a receipt should get the **same signed receipt** after a change of database. The [Format 1 storage rehearsal](../deploy/postgres/test-recovery.ts) checks this requirement directly against PostgreSQL. The Format 1 HTTP adapter has been removed. It preserves a contiguous prefix of encrypted returns, including earlier revisions. It can switch databases while voting is open when operators can still fence the source. It never resets the deadline.

This is a reference protocol with a trusted coordinator. It has been exercised with disposable local PostgreSQL databases, synthetic voters, the Lean verifier and a simulated object store. No production infrastructure, disaster recovery guarantee or independently assessed fault tolerance is implied.

## What has to survive

| Custodian | Durable state | Property checked |
| --- | --- | --- |
| Election operators | Authenticated pin, configuration and sorted public roll | Lean configuration validation and roll reconstruction precede replay. |
| Archive | A protected version of each exact signed cast row, including each superseded revision | The recovery reader checks object version, exact row SHA-256, slot order, Lean inspection and board byte hash. |
| Separate authority | One current writer binding, generation, retained count, hash chain, handoff history and at most one unconfirmed signed row per pin | Acknowledgment waits for an independent, durable prefix. The authority also consumes random, expiring status nonces across replicas and writer changes. |
| Four witnesses | Separate signing keys and durable per-key checkpoint cursors, plus copies of certificates | At least three distinct pinned keys must sign the same observation. Each signer checks its previous prefix on every replay. |

Deploy the authority on a separately managed PostgreSQL writer, outside the intake failure domain. Restrict its backups, administration and access paths independently. Never restore its state along with a ballot database. Only the archive worker can propose or advance retained rows using runtime grants. Its private write intent contains the **whole signed encrypted return**, so the authority needs the same privacy protections as the archive. The ordinary observer sees hashes and versions, and needs separate read permission on the archive. Dedicate each authority database to the elections visible to that observer.

The [coordinator](../deploy/postgres/recovery.ts) acquires a shared authority row lock across each protected primary operation. The coordinator compares the primary count and root with the authority before and after that operation. The sole catch-up exception lets a worker confirm the exact immediately preceding root after independent retention succeeded. Any other caller that finds the primary exactly one row behind is looking at a confirmation in progress, which follows its retention within milliseconds. It lets go of the lock and looks again, four times in about a tenth of a second, before it refuses. Every other disagreement is refused at once. On disagreement or authority outage the storage adapter withholds success. The independent store records the first signed row **before** a conditional object write. After read-back, the authority commits the version and hash before the primary can expose the receipt. It commits them only while the primary still serves the slot before that row, so the authority never moves past a source that has been retired. A lost response can therefore be retried without adopting a different randomized signature.

## Prepare a fresh deployment

1. Install [the ballot schema](../deploy/postgres/001_intake.sql) and [ballot grants](../deploy/postgres/grants.sql) in a fresh primary. Install [the authority schema](../deploy/postgres/authority.sql) and [authority grants](../deploy/postgres/authority-grants.sql) under a separate owner. Create the distinct login roles named in each grant file first. Neither owner belongs on a service task. These scripts describe a new installation. Rehearse older data migration outside an active election.
2. Pin `SV_ELECTION_PIN` independently. Use `SV_DATABASE_URL_FILE` for the current primary and `SV_AUTHORITY_DATABASE_URL_FILE` for the authority. The corresponding environment URLs are supported. Use `SV_CA_FILE` and `SV_AUTHORITY_CA_FILE` for private trust roots. Protect bound SQL parameters, command histories, logs, temporary board files and backups. Database sessions carry sensitive inputs.
3. Run `node deploy/recovery.ts keygen TOKEN_FILE` on the initial deployment. This creates an exclusive owner-only file with a fresh 32-byte secret and prints the public SHA-256 binding. Keep the binding for handoff. Mount the secret read-only using `SV_WRITER_TOKEN_FILE`. Never supply it in a command argument.
4. As authority owner run `node deploy/recovery.ts init PUBLIC_DIR`. As primary owner run `node deploy/worker.ts provision PUBLIC_DIR`. Both use the same token and verified election. Return the owner credentials to custody before admitting returns. Use the role pairs below for the [storage tests](hosting.md#reproduce-without-a-cloud-account) and [operator commands](hosting.md#hosted-operator-handoff).

| Process | Ballot login | Authority login |
| --- | --- | --- |
| Direct intake calls | `sv_in` | `sv_gate_in` |
| Archive worker | `sv_archive` | `sv_gate_archive` |
| Freeze | `sv_close` | `sv_gate_in` |
| Observing witness | None | `sv_gate_observer` |

Provisioning binds the primary to the writer token. Archive and freeze jobs use that token and connect to the separate authority. The lower-level adapter also supports explicitly unbound polls for local baseline tests. A bound poll rejects an omitted or mismatched gate. Keep the public directory read-only with authenticated `election.json` and `roll.json`. Set AWS archive variables as in the hosting guide for archive reads or writes. No recovery command needs the KMS receipt signing key.

## Take a checkpoint

Have an independent observer issue a fresh challenge. Transfer that specific request to the witnesses and retain the original for verification. Each witness runs the second command on its own system with its own key, cursor, archive reader and authority observer login. The collector and verifier can work offline with public inputs. Use new output paths each time.

```sh
node deploy/recovery.ts challenge PUBLIC_DIR REQUEST_JSON
node deploy/recovery.ts attest PUBLIC_DIR REQUEST_JSON WITNESS_KEY_JSON VOTE_JSON
node deploy/recovery.ts certify PUBLIC_DIR REQUEST_JSON CERT_JSON VOTE_A VOTE_B VOTE_C
node deploy/recovery.ts verify PUBLIC_DIR REQUEST_JSON CERT_JSON
```

Schedule observations throughout voting, on operator changes, after recovery and before closing. Witnesses replay every protected row through the selected prefix. Later rows may arrive during a live observation. A verifier needs a previously issued request or an independent authenticated record of it. A valid old certificate alone says nothing about the latest count. Compare observations between custodians and stop on a fork or a missing return. The signing state is stored beside each key as `KEY.prefix` with a short-lived exclusive lock. After a crash, inspect any remaining lock and verify exclusive custody and state before removing it. Keep the cursor and key together, never clone them into concurrent signers, and retain their history independently. File permissions and synchronization alone cannot stop an operator from restoring both.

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

Use the same protected witness key file and state directory for each live observation and the final signature. The [shared signer](../remote/witness-state.ts) takes one exclusive lock for both operations. It verifies the saved statement and signature in `KEY.prefix` before using them. The signed statement commits to the number of retained returns and the SHA-256 of the exact inspected board. The signer refuses the old unsigned cursor format. If migrating a prior rehearsal, recover the authentic signed checkpoint from the independent witness records and verify its provenance before resuming. Never clear a cursor to make an error go away.

At close, Lean inspects a private snapshot of the proposed board. The witness hashes the header, all eligible key rows and the previously acknowledged number of cast rows from that snapshot. A shorter board, changed prefix or invalid prior signature stops signing. This also catches a different randomized receipt signature when the logical closing digest is unchanged. A valid extension can close. The signer persists `KEY.close` before releasing its signature, permits another signature for that same digest and refuses further live endorsements. A source already frozen cannot hand off to an open replacement.

Treat the state files, key and lock as one custody unit. Filesystem synchronization protects against ordinary interrupted writes. It cannot prevent a privileged operator from deleting or rolling back a whole directory. Recover an abandoned lock only after verifying the process is gone and reconciling the last signed state with independent copies. Use separate operators, durable storage and rollback protection for any external exercise.

## Change writers while voting is open

1. Quiesce new admissions and drain the reserve queue. Create a **new** token on the replacement host. Transfer only its public binding to the old side. Require independent operator review of the source, pin, destination, generation, latest witnessed prefix and both public bindings.
2. Run `node deploy/recovery.ts halt PUBLIC_DIR OLD_BINDING NEW_BINDING` with authority and **old primary** owner access. It waits for admitted calls, checks the old root against the authority, retires the source in PostgreSQL, then commits the authority fence. The source is the database instance the authority bound to the current generation. A candidate that lost an earlier promotion carries the same binding and is refused as `wrong-primary`. Direct application SQL on that source now fails too. Unprotected outstanding reservations block retirement. Drain and retry. The single signed in-flight row may remain if it matches the authority's intent exactly. Revoke old task credentials and isolate the retired source.
3. Run `node deploy/recovery.ts settle PUBLIC_DIR` with authority owner and conditional archive write access. It completes the exact outstanding intent, if any. A conflicting object or ambiguous read stops progress. The step is safe to repeat. Obtain a fresh `handoff` request and certificate with the four checkpoint commands above. Each witness must check the full stopped history, including absence of a next slot. A live observation cannot authorize promotion.
4. Install only the ballot schema, roles and grants in an empty destination. Switch the **operator** primary URL to that destination and the token file to the successor. Run `node deploy/recovery.ts stage PUBLIC_DIR CERT_JSON` with both owners and read-only archive access. It verifies the current request, quorum and complete archive again. It recreates the roll, admissions, revision indices, times and exact receipts in a transaction with the target disabled. A conditional authority update consumes the challenge and binds one random destination instance to the new generation. Even simultaneous candidates using the same token cannot both win.
5. Run `node deploy/recovery.ts finish PUBLIC_DIR` with those owners and the successor token. It checks the winning instance and signed transition, recomputes the roll and every staged row's hash, version chain and indexed fields, and enables only the verified target. Return owner credentials to custody. Open the replacement store, verify a retained receipt, check that a spent status nonce is still refused and obtain a fresh witness observation before resuming admissions. Use the original pin and cutoff.

## Stop conditions and remaining work

- A crash between local retirement and the authority commit leaves the primary disabled. Check the authority phase and repeat the same halt if it still shows the old active generation. A worker that was in flight cannot move the authority past the retired source in the meantime. The authority records a retained row only while the primary still serves the slot before it, so the row stays the authority's intent and `settle` completes it after the repeated halt. A committed halt remains stopped until an authenticated handoff. There is no timeout-based takeover.
- If staging fails before the authority claim, retain the disabled database for forensics and use a fresh empty target after checking the stopped generation. After the claim, resume with `finish` on the winning instance. If activation's response was lost, inspect the binding, generation and service startup checks before retrying. Never manually clear retirement to bypass a failed check.
- A source that cannot be reached for fencing, a missing authority, a lost winning instance or a contradictory archive requires a separate infrastructure incident procedure. There is no automatic regional failover for these cases. Never expose restored snapshots to traffic or deploy a current token to a clone. Runtime checks assume one trusted primary per binding, durable independent authority state, uncompromised application paths and independently held witness state. Database owners can bypass SQL role restrictions. Credential revocation, network quarantine and proof of single-writer infrastructure remain operator responsibilities.
- An unretained reservation lost **before** it reaches the authority can disappear in a primary disaster. The voter receives no signed success for it. Preserve the exact envelope on the device, retry against the recovered store within the election window and escalate unresolved returns. Normal handoff refuses to discard a visible pending queue.
- The cutoff is a latch in each ballot database. Once a preflight, reservation or freeze has read that database's clock at the cutoff, the database reserves nothing more, whatever its clock reads later. A clock that runs ahead of the cutoff therefore ends voting on that database early. An exact retry of an earlier reservation is still answered. During a controlled handoff, `halt` reads the locked source’s latch and sets `sv_guard.writer.ended` in the authority transaction that stops the generation. A repeated halt reads the same bit from the retired source after an interruption. The authority never clears it. `finish` applies it in the same commit that enables the winning target, even if the target’s clock is behind. The authority protects this bit separately from the witnessed prefix. A restored snapshot that lost the bit before handoff cannot recover it from receipts. Check clocks independently before routing traffic. Use a fresh rehearsal authority schema. An older stopped handoff without that column needs reconciliation with the retired source before any promotion.
- Full replays and sequential object reads take time. Measure worst-case catch-up, per-slot latency, database lock duration and outage budgets with realistic synthetic traffic. Repeat on separate hosts under partitions, storage failures and clock skew. The disposable test uses separate databases in one cluster and simulates the archive. It exercises no cloud service and gives no cross-region durability measurement.

Run `PG_BINDIR="$(pg_config --bindir)" ./deploy/test-postgres.sh deploy/postgres/test-recovery.ts` after the [local prerequisites](hosting.md#reproduce-without-a-cloud-account). The test covers a lost confirmation, interrupted upload, inconsistent archive, consistent rewrite rejected by a witness cursor, replayed challenge, deficient quorum, pending queue, competing targets, damaged staging, status nonce replay across handoff, stale writer and a subsequent replacement vote.
