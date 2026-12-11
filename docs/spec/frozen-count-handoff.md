# Handing off a frozen count

The [Format 2 supervisor](../../remote/format2/frozen-transfer.ts) can move a guarded count from writer A at generation 0 to B at generation 1 on one reachable PostgreSQL primary. Voting stays frozen. B reuses every confirmed contest row and resumes at the first unsigned contest. [Run the rehearsal](../recovery.md#hand-off-a-frozen-count)

## Where can the count stop?

For *n* contests, stop after the signer confirms the first *k* signed rows in order and before it grants the next signing request. The range is **1 ≤ k < n ≤ 256**. These are contest rows, independent of how many voters cast ballots. A single-contest election has no such stopping point.

The close ledger must still hold the individual rows at serial 16. An empty list, an unconfirmed append, a full list even before compaction, or a completed batch rules out handoff. An extra signer slot also blocks the move, even if its signed result never reached the recorder.

The [count ledger limits](../../remote/format2/close-custody.ts) still apply. The framed statements and the framed signed pairs each have a 16 MiB aggregate limit. Each signed pair includes the length words for its entry and body. An entry may occupy at most 65,535 bytes. The election and tally must also fit their normal packet limits.

## What establishes authority?

A trusted supervisor stops both writers and signer dispatch, authenticates both logins, identifies the original primary and excludes competing transfers and other writable copies. Only the supervisor gets the administrative handles. The recorder pipe provides no transfer operations.

Call `await transferFrozenCount(scope, ports)`. Supply [`FrozenScope`](../../remote/format2/frozen-evidence.ts) independently of the copies under review. It names the source and destination logins, the original `primaryIdentity` and `signerIdentity`, and the original count signer `binding`. That binding fixes the definition and election pins, frozen size and root, SHA-256 of the exact frozen SVA1, reservation and close ledger IDs, and SHA-256 of the raw public key. Two signer instances with the same key can have different histories.

| Supervisor port | How to obtain it |
| --- | --- |
| `primary` | [`frozenPrimary(owner, source, destination, pins)`](../../deploy/postgres/transfer.ts) uses the database owner and two distinct, provisioned writer roles. The [primary identity](../../deploy/postgres/frozen-primary.ts) binds the cluster system identifier and database name. The test reads `(await primary.read()).identity` while the original primary is known. A physical clone can share it. |
| `custody` | [`frozenCountCustody(authorityPath, ledgerPath, closeBinding, source, destination)`](../../remote/format2/frozen-count-custody.ts) checks the acknowledged binding in the original journals. Pass `closeId` as `closeBinding.id` alongside `reservationId`, `pins`, `head` and `historyDigest`. |
| `retained` | Supply a callback calling [`readRetainedSnapshot(prefixPath, pins)`](../../remote/format2/prefix.ts) on the stopped prefix. |
| `signer` | Reopen the [original checkpoint and signer store](../recovery.md#run-the-local-count-signer). Pass the independently saved checkpoint identity to [`frozenSigner(store, signerIdentity)`](../../remote/format2/frozen-signer.ts). |
| `decision` | Provision [`openFrozenDecision(path, true)`](../../remote/format2/frozen-decision.ts) once before counting. Reopen with `openFrozenDecision(path)` on every attempt. Protect this file and the latest signer checkpoint independently against rollback. |

## What must agree?

Each invocation [verifies the stopped evidence](../../remote/format2/frozen-evidence.ts) before changing any store. Lean checks the election evidence. The supervisor compares the individual stores and recognizes only the writer and fence combinations allowed at each step.

| Evidence | Required agreement |
| --- | --- |
| Primary | Initially A owns the election and B has no row for it. Check grants, role identities, history, completed reservation slots and journal bytes. The reservation serial must account for every completed slot and the freeze. |
| Freeze | Verify the witnessed SVA1 under the supplied pins. Primary and retained bytes, head and freeze markers agree. Reservation custody confirms the frozen head with no pending reservation. If the journal holds a witness note for the last admission, its resulting history digest must match the frozen SVA1. Scheduled clocks agree at or beyond cutoff. Manual elections have no clock. |
| Close | The primary and ledger agree byte for byte on all five acknowledged requests and responses through guardians. Rebuild the witnessed close and guardian-derived statements. |
| Count | At ledger serial 16, the pending request matches the reconstruction, including guardian mode, signer policy, key digest and all *n* ordered statements derived from the verified guardian response. Verify canvass record key 0 and threshold one. The primary has neither counts nor count witness. |
| Signer | Lean verifies the *k* signed rows and returns their unsigned statements. Check these against the first *k* reconstructed statements. Match every framed entry and body to its signer slot and require acknowledgment of exactly *k* rows before compaction. A fork can preserve the head, serial and last row while changing an earlier signature. |

## How does B become active?

1. Set the signer gate for A/0 to `draining` to block new grants.
2. Confirm the signer fence against its checkpoint. An uncertain key outcome blocks handoff.
3. Fence A in reservation custody.
4. Record one immutable decision digest covering the verified evidence, both writers, primary, signer instance and expected checkpoints before and after promotion. For a saved admission note, include the SHA-256 digests of its predecessor history, the note itself and the resulting history.
5. Reread every stopped copy against the approved digest. Rebind the original close ledger to B, preserving serial 16 and all *k* signed rows.
6. Move the election history, slots and journal to B in one owner transaction. Leave A retired for this election.
7. Promote the same signer to B/1 with its confirmed slots intact. Reservation custody still blocks the recorder.
8. Activate B in reservation custody and retire A. Recheck the resulting state and decision before returning.

Each change checks its local prior state. The supervisor rereads the stores between phases and compares the evidence digest. After a lost reply, repeat with the same inputs before allowing B to count. An existing authorization must match exactly. A new invocation can recognize completed steps, including activation. A disagreement stops the transfer without undoing committed steps.

## What has been checked?

The [PostgreSQL test](../../deploy/postgres/test-frozen-handoff.ts) stops after two of three contest rows with no ballots and external guardian replies. It loses all eight commit replies in sequence, reopens every store, rejects a delayed A/0 request and verifies B’s tally and byte-identical retry. It also refuses a different successor, a substituted signer identity, a shortened ledger and a missing guardian response.

A second PostgreSQL case stops after one of two rows. It uses public rehearsal guardian secrets and carries four admissions across a lost database move reply. The final check verifies the replacement ballot and which ballots count in each district contest.

The [evidence tests](../../tests/test_frozen_evidence.ts) check every nonempty partial list for two, three and four contests, including a refusal for a different valid signature on the same statement. The [SQLite custody test](../../tests/test_frozen_count_custody.ts) moves 255 of 256 rows using synthetic bytes to exercise the storage limit. The [supervisor tests](../../tests/test_frozen_transfer.ts) check that a change after approval prevents rebinding.

Run `node specs/check.ts frozen-count-handoff` for scenarios and simulation, then `node specs/check.ts verify frozen-count-handoff` for bounded exploration. The bounded cases cover zero through *n* completed rows for one through four contests. Weakened rules expose premature activation, transfer of a fork and acceptance of empty or full lists. The [model](../../specs/frozen-count-handoff.qnt) represents row bytes by hashes and holds the verified election and close fixed.

The rehearsal depends on authenticated roles, stable grants, exclusive access and current independent authority records. The primary reader accepts at most 256 stored histories including the opening. It cannot recover a lost primary, reconcile a signer behind its checkpoint or detect a coordinated rollback of all copies. It covers a single writer change during a partially signed count. Ordinary promotion remains open-only and ordinary PostgreSQL transfer refuses guarded sources. [Signer limits](count-signer-fencing.md#evidence-and-limits)
