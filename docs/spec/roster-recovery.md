# Can a new registrar use an earlier roster approval?

**Proposal for review.** A change of registrar would preserve every spent
revision and challenge for the same election reference. An approval from a
withdrawn key could no longer start enrollment, even if it had time left.

The [signed roster rehearsal](../organizer.md#sign-the-voter-list-and-election-together)
currently checks revisions per public key and reference in one
[local journal](../../remote/organizer/approval-store.ts). Changing the key
starts a separate history. The independent checkpoint and recovery procedure
below are proposed additions. The [signed statement](submission-wire.md#registrar-approval-before-enrollment)
and public election record stay unchanged.

## Who keeps the evidence?

- The registrar controls the roster signing key separately from the organizer
  sign-in account. The organizer keeps the proposal, account approval and local
  journal. The stable election reference is distinct from the account code.
- An independent custodian protects the latest checkpoint against rollback.
  It binds the stable election reference, the sequence of withdrawals and
  appointments, the active public key or vacancy, and the current roster revision
  and digest. It preserves the exact ordered claims, including the signed
  statement, detached signature and enrollment challenge. The challenge is
  recorded with the approval but is outside the registrar’s signature. The
  custodian attests to acceptance while the key and approval were current.
  The signed statement alone cannot prove when a claim committed.
- The supervisor authenticates the custodian and election reference independently
  of the supplied files. An authentic old checkpoint cannot establish the
  custodian’s current decision.

## When may enrollment start?

1. Require exact agreement between the journal and checkpoint. At the custodian,
   serialize claims with key and roster changes. Check the active key, reviewed
   scope, current roster and 15-minute approval window.
   Refuse a reused challenge or election code. The revision must exceed every
   revision already consumed for this reference, including under earlier keys.
2. Commit the claim at the custodian first. **That commit spends the approval.**
   Then save the matching evidence locally.
3. Before releasing the [enrollment messages](submission-wire.md#enroll-test-public-keys),
   serialize the final permission check with withdrawal. Require both copies to
   agree and the same key and roster to remain current. The time limit applies
   at claim. Only the original uninterrupted caller can use this permission once.
   The model treats release of all four messages as one decision.

Withdraw the old key even if the local copy is behind. Leave the role vacant
until a separate decision approves the successor. Keep the reference and all
prior evidence. The [existing journal](../../remote/organizer/approval-store.ts)
pins the policy when an election code is first staged, even before a claim.
Use a newly reviewed proposal and code for the successor’s signature. Changing
the proposal ID cannot rebind the original code. A withdrawn successor leaves
the role vacant.

## What survives an interruption?

| Finding | Proposed response |
| --- | --- |
| The custodian confirms no commit | Start a fresh review against the current roster. |
| Commit confirmed, local copy missing or older | Preserve the original files. Restore only from complete evidence authenticated against the latest checkpoint. Compare again before new work. |
| Lost reply or restart after commit | Keep the claim spent, even if no device signed. Copying the evidence cannot restore permission to dispatch. |
| Custodian unavailable, uncertain commit, or conflicting evidence | Stop enrollment and preserve the original evidence for review. Never infer an unused approval from an empty file or a revision number. |

Recovery here covers the roster decisions for one election reference. The
journal also tracks challenges across elections, account approvals and poll
bindings. Preserve those checks. A single roster checkpoint cannot rebuild
the whole database or [resume device enrollment](../../remote/format2/enrollment-proof.ts).

### Rehearse a restart

The [local guard](../../remote/organizer/roster-recovery.ts) takes a reviewed
registrar policy and the approved election stages. Provision the first
checkpoint once with `initialRosterSnapshot`. On restart, `openRosterRecovery`
reads the current checkpoint from a separate custodian. It replays up to six
changes, roster updates and approval claims. A previously trusted checkpoint
can also require the returned history to extend that exact sequence.

The custodian serializes decisions, authenticates the history and attests
to the time of each earlier approval. A fresh claim uses the Lean-checked
approval. If the reply disappears after commit, the claim stays spent.
Copy the current evidence explicitly after reopening. Permission to contact
a device exists only in the handle that made the claim and expires on restart.
The [test](../../specs/mbt/roster-recovery.ts) stops at that decision.
The live enrollment service still uses its own journal.

The [SQLite custodian](../../remote/organizer/roster-authority.ts) stores
the current checkpoint in a private file. Create it once using
`openRosterAuthority(path, original, reviews, "create")`. Save the returned
`id` and the latest snapshot independently. To reopen, pass `{ id, prior }`
as the last argument. The ID detects substitution of a new file. Only the
retained history can distinguish an older backup of the same file.

Run `node tests/test_roster_authority.ts` with the poll CLI built. The
[test](../../tests/test_roster_authority.ts) kills the claiming process on
both sides of the SQLite commit, races two claimants and withdraws the key
before dispatch. The local file and its checksum stand in for a separately
protected service. Losing both copies still defeats rollback detection.

The [bounded model](../../specs/README.md#proposed-registrar-rotation-and-journal-recovery)
covers one successor, two revisions and at most two claims. Restoring both
copies can revive a withdrawn key or spend a challenge twice. Who authorizes
replacement, how to authenticate the latest checkpoint and clock, and how to
resolve conflicting copies or work already sent to devices remain open.
