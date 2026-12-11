# Handing off a frozen count

A recorder stops after two of three contests. Its signer has confirmed both signed rows. The successor should resume at the third statement while voting stays frozen.

**Proposed protocol.** The [bounded model](../../specs/frozen-count-handoff.qnt) moves one writer role from A at generation 0 to B at generation 1 on one reachable, authoritative primary. The recording service does not yet implement this move.

## What establishes authority?

A trusted supervisor authenticates both writers and identifies the primary. A stopped restore qualifies only if an independent operator can account for all work and exclude every other writable copy, including the former primary.

Protect the transfer decision and latest signer checkpoint independently of the primary, signer and custody ledgers. The checkpoint binds the signer instance, revision and state digest. Two instances holding the same public key can have different histories.

## What must agree?

Read the stores independently. Compare their contents against the trusted inputs and the expected writer for each step.

| Evidence | Required agreement |
| --- | --- |
| Roles | Initially A holds the primary and close ledger roles, reservation custody names A as active and the signer serves A/0. B is a distinct, inactive successor. Verify actual grants and exclude competing transfers. |
| Freeze | Verify the witnessed SVA1 under the independent definition and election pins. Primary and retained history bytes, size, root and freeze markers agree. Reservation custody confirms the same frozen head with no pending reservation. Scheduled clocks agree at or beyond cutoff. |
| Close | The acknowledged binding fixes both custody IDs, pins, frozen head and history SHA-256. Compare the exact request and response bytes for freeze, voting, canvass, close witness and guardians in the primary and ledger. Rebuild the signed close and guardian-derived statements with Lean. |
| Count | At ledger serial 16, compare the pending request byte for byte with the reconstruction, including guardian mode, signer policy, key digest and ordered statements. Verify canvass record key 0 and threshold one. The primary has neither counts nor count witness. |
| Signer | Match the request digest, two confirmed rows before compaction and every framed entry and body against the signer's retained slots. Refuse extra or unresolved slots and unknown progress. A fork can preserve the head, serial and last row while changing the first signature. |

## How does B become active?

1. Stop dispatch. Fence A/0 at the signer, drain admitted work and confirm the durable fence against the latest checkpoint. An uncertain key outcome blocks handoff. Fence A at reservation custody.
2. Reconcile the stopped copies. The independent transfer authority records one immutable authorization binding the evidence, primary, writers and generations.
3. Rebind the original close ledger to B. In one primary transaction, move all election rows to B and retire A. Advance the same signer to B/1 and confirm its new checkpoint. Keep both writers disabled.
4. Reread every committed copy. Only after all roles, fences and evidence match may reservation custody activate B. Issue B/1 a fresh authenticated channel and recheck authority on each use. Only the current writer may request a signature or recover a saved reply. Reject delayed work from A.

Each change compares the exact prior state before writing. After a crash or lost reply, resume the same decision and successor. Skip a completed step only after verifying its entire result. A missing authority, stale checkpoint, fork or unexpected role keeps the count paused.

## What has been checked?

Run `node specs/check.ts frozen-count-handoff` for scenarios and simulation, then `node specs/check.ts verify frozen-count-handoff` for bounded exploration. Weakened rules expose premature activation and transfer of a fork. The model represents row bytes by hashes and holds the verified election and close fixed. It assumes authenticated identities, a current independent checkpoint and a transfer authority protected against rollback.

The [recorder tests](../../tests/count-signer-ack.ts) exercise prefix and compaction recovery. The [signer test](../../tests/test_count_signer_crash.ts) supplies a test authorization callback for promotion. Today [reservation custody](../../remote/format2/reservation-custody.ts) permits promotion only while open, and [PostgreSQL transfer](../../deploy/postgres/transfer.ts) accepts ordinary custody only. Recovery after primary loss and protection against coordinated rollback remain open. [Signer limits](count-signer-fencing.md#evidence-and-limits)
