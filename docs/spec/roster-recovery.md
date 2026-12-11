# Can a new registrar use an earlier roster approval?

**Proposal for review.** A new registrar would inherit the spent revisions
for each election. A challenge spent in one election would stay spent across
the whole group. Withdrawing a key would stop every unused approval from
that key, even if it had time left.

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
  statement, detached signature, issue time, claim time and enrollment challenge.
  The registrar signs the issue time. The custodian records the challenge and
  samples the claim time while holding the writer lock. The
  custodian attests to acceptance while the key and approval were current.
  The signed statement alone cannot prove when a claim committed.
- The reviewer independently confirms the custodian ID, approved election
  plans and current checkpoint digest. An authentic old checkpoint cannot
  establish the custodian’s latest decision.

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

The private rehearsal retains roster decisions and a commitment to the
original poll binding for each election in a fixed group. It omits account
approvals and later role changes. It cannot rebuild the organizer’s database
or resume device enrollment from a claim alone.

### Rehearse a restart

The [local guard](../../remote/organizer/roster-recovery.ts) takes a reviewed
registrar policy and the approved election stages. Provision the first
checkpoint once with `initialRosterSnapshot`. On restart, `openRosterRecovery`
reads the current checkpoint from a separate custodian. It replays up to seven
decisions including key changes, a roster update, claims and a poll binding. A previously trusted checkpoint
can also require the returned history to extend that exact sequence.

The custodian serializes decisions, authenticates the history and attests
to the time of each earlier approval. A fresh claim uses the Lean-checked
approval. If the reply disappears after commit, the claim stays spent.
Copy the current evidence explicitly after reopening. Permission to contact
a device exists only in the handle that made the claim and expires on restart.
The [test](../../specs/mbt/roster-recovery.ts) stops at that decision.
The live enrollment service still uses its own journal.

### Resume between device signatures

In the [private rehearsal](../../remote/organizer/enrollment-round.ts), the
**issuer and all four devices stay running**. Only the process collecting
signatures restarts. This procedure is separate from the organizer dashboard.

1. The issuer calls `startEnrollmentRound` with the approved roster and proposal,
   authority keys, original device keys and signed registrar approval. Lean
   rebuilds the approved scope. The issuer spends the claim once, binds the
   signing journal to that claim and all four ordered keys, and keeps the
   one-use completion capability. Protect its checkpoint separately.
2. On each start, `collectEnrollmentRound` opens the existing journal. It checks
   the account, approved stage and current custodian evidence against the
   local approvals. Lean reconstructs the messages for the original challenge
   and rechecks every saved reply. Each remaining device gets a durable grant
   before dispatch. An unresolved grant stops the round.
3. Only the original issuer can call `complete()` to obtain a setup receipt.
   It rechecks the four signatures, approval and signing journal. Losing the
   issuer, a required device or a journal cannot authorize another attempt.

Run `node tests/test_enrollment_round.ts` with the native verifier built.
The [test](../../tests/test_enrollment_round.ts) kills the collector after
two signatures, after a grant and after the final signature. It checks one
witnessed opening and refuses an older approval journal. The custodian and
signer checkpoint must stay current. Restoring every copy together is outside
this test.

### What if the voter loses a device during enrollment?

The [private rehearsal](../../remote/organizer/roster-enrollment.ts) connects
the custodian to the organizer’s signed approval journal before a poll is
bound. The supervisor supplies one independently authenticated organizer
account throughout. Given a staged, approved proposal, pass
`rosterEnrollmentClaim(journal, account, authority, id, grant)` to
`pending.enroll(scope, claim)`. It holds the local writer lock while the
custodian spends the approval, then commits the local evidence. It locks
the journal again to compare all spent claims for this election reference
and check the original caller’s permission at the custodian.

After restart, use the [reviewer’s checkpoint](#how-does-a-reviewer-check-a-restored-custodian)
and call `inspectRosterEnrollment(journal, account, authority)`. A match
confirms the saved evidence only. It cannot issue another signing request,
establish delivery or recover a device key. A missing claim, conflicting
evidence or a bound poll stops this pre-poll procedure. The check reads
the binding rows as well as the approval marker. For a poll bound through
the procedure below, the independent checkpoint still stops enrollment if
a complete older backup predates both local records.

Run `node tests/test_roster_enrollment.ts` with the poll CLI built. The
[test](../../tests/test_roster_enrollment.ts) interrupts both sides of the
local commit and withdraws a registrar before dispatch. In a separate case
the voter loses the device after signing but before returning its proof.
A second, separately reviewed stage in the original plan uses a new device,
corrected roster revision, new election code and fresh approval. Who may
approve that correction and how to authenticate the voter remain open.

### Can a restored journal reopen enrollment after a poll was bound?

In the private rehearsal, start with a fresh election and use
`bindRosterPoll(journal, account, authority, access, poll)` once. The
supervisor supplies the actual post-enrollment poll and an independently
held [access checkpoint](../../remote/organizer/access-checkpoint.ts)
initialized for it. The supervisor still has to establish that enrollment
succeeded and that the account and assignments are authentic.

1. Under the journal’s writer lock, compare every spent claim. Require the
   latest claim’s proposal and scope, current roster and registrar key, the
   authenticated account and the two original active roles.
2. The custodian commits the binding first. This permanently ends enrollment
   and roster corrections for that reference. A later key withdrawal preserves
   the binding. The journal then commits the binding row and approval marker.
3. Check both stores and access again. Export the group checkpoint and retain
   the latest digest independently. After a restart, first use
   `inspectRosterPoll(journal, account, authority, access, poll)`. It checks
   the original handoff and grants no access. If it fails, preserve the
   files for review. Never repeat the original bind.

The private `pollDigest` binds the two original accounts to the approved poll. The [protected supervisor](../../scripts/dev/poll.ts) creates its access checkpoint with `{path: withdrawalPath}`. On a stopped rehearsal, reopen the checkpoint with `{path: withdrawalPath, id: retainedId}`, using the original independently retained **Role checkpoint ID**. Protected checkpoints require that file and ID. There is no in-place upgrade from an earlier rehearsal.

The [commitment](../../remote/organizer/access-withdrawal.ts) uses SHA-256 over `SafeVote/roster-poll/v2`, a zero byte and a compact UTF-8 JSON array. Its fields in order are proposal ID, registrar account, definition, roll, election code, issuer origin, operator account, lowercase SHA-256 hex of the replacement body and credential separately, and role checkpoint ID. The two-file control uses the v1 domain and omits the final ID. Neither replacement bytes nor account references are added to the exported packet.

The [withdrawal authority](../hosting.md#supervised-role-handover) commits the digest of both role histories before either local copy advances. The [interruption tests](../../tests/test_registrar_withdrawal.ts) cover restores of both local files, a different authority and a substituted assignment at the same serial. A rollback of all three files can still hide a withdrawal. The access file can change between checks. The live service and polls bound outside this rehearsal have no independent roster binding decision. An older unbound checkpoint cannot establish permission to correct those polls.

### Can a supervisor finish an interrupted poll binding?

Only in a stopped private rehearsal with a protected role checkpoint.
A crash after the independent binding and a complete local restore to
just before binding look the same. The supervisor can finish the journal
write in either case if the exact evidence survives.

1. Stop all writers. Independently establish the original poll, both account
   assignments and the role checkpoint ID. Reopen the protected access
   checkpoint and the existing journal with the current registrar policy.
2. [Review the group](#how-does-a-reviewer-check-a-restored-custodian)
   using the independently authenticated latest digest **after binding**.
   Keep the live `group` and the exact `checked` object returned by import.
3. Call `recoverRosterPoll(journal, account, group, checked, access, poll)`.
   Under the journal writer lock, the supervisor checks the entire group
   against the review, every local claim for this reference, the current
   registrar key and roster, the exact poll commitment and both original
   active roles. A missing approval or claim, a withdrawn key, a changed
   role, a different assignment or a change in any group member stops recovery.

If the marker and row are both absent, recovery commits them together.
A matching pair needs no write. If only one survives or the row differs,
stop. Recovery repeats the checks after commit. A failure then can mean
the write already committed. Keep the files stopped and review again.
The [SQLite test](../../tests/test_roster_enrollment.ts) kills the process
on both sides of commit and checks the fresh readback and exact retry.

This operation never changes the independent binding, reopens enrollment,
issues a grant or repairs a role. The stores do not commit atomically as
a group. Keep them stopped throughout and protect the latest observations
independently. A coherent rollback of all trusted copies remains undetectable.

### How does a reviewer check a restored custodian?

All elections that share a spent-challenge check must use the same private
[SQLite file](../../remote/organizer/roster-authority.ts). Each plan pairs
the original registrar policy with its approved stages as `{ original, reviews }`.
Create the group once with `openRosterGroup(path, plans, "create")`.
Use `group.authority(reference)` for one election. Its key, revision and
permission to dispatch remain separate. One transaction checks every spent
challenge before committing a claim. Separate files cannot enforce that rule.

After a decision, call `group.exportCheckpoint()`. Keep the returned `bytes`
privately with the reviewer. Protect the latest `digest` and `group.id`
independently of both the packet and database. The rehearsal packet contains
the UTF-8 string `SafeVote/roster-group/v2`, a zero byte, the 64 lowercase hex
characters of the ID and up to 1 MiB of canonical JSON in election-reference
order. The digest is SHA-256 over the whole packet. It does not authenticate
its sender or tell the reviewer which copy is current.

In a fresh process, supply the reviewed plans and independently confirmed
ID and digest. If the reviewer already holds a trusted snapshot, pass it as
`prior` to require an exact extension of every history. Otherwise omit that field.

```ts
const checked = await importRosterCheckpoint(bytes, plans, { id, digest, prior });
const group = openRosterGroup(path, plans, checked);
```

Import takes one snapshot of the packet, verifies its digest and replays every
decision against the approved plans. For each claim the [reviewer](../../remote/organizer/roster-authority.ts)
asks [Lean](../../SafeVote/Format2/RosterApproval.lean) to reconstruct the exact
signed statement and verify the registrar’s signature at the recorded claim
time. This includes earlier registrars who have since lost the role. The
reviewer compares the reconstructed bytes with the saved statement. This
check can run after expiry. It never creates a new grant.

Keep the custodian stopped during review. Passing the complete import result
to `openRosterGroup` requires the first read to match the reviewed digest
exactly. Even a valid extension needs a new export and independently confirmed
digest. A running writer opening with only `{ id, prior }` uses that history as a
minimum and can accept later entries. Its local read checks structure and
ordering. Only the portable import repeats the signature checks.

The claim time is the custodian’s observation under lock. It cannot prove
when the database committed or whether the clock was correct. The v2
checksum domain covers both the private database and exported packet.
Earlier rehearsal databases and packets lack these observations and fail
review. Start a new rehearsal for v2. The public election format is unchanged.

Stop on disagreement, even if only a different election changed. A retained packet cannot detect
the loss of a later decision that the reviewer never learned about.
It cannot replace a missing custodian or restore permission to contact a
device. For a single election,
`openRosterAuthority` uses the same storage. Use a group with one plan to
export a packet.

Run `node tests/test_roster_authority.ts` with the poll CLI built. The
[test](../../tests/test_roster_authority.ts) races claims across elections
and kills the claimant on each side of commit. A fresh reviewer process
checks the packet with its clock advanced one day, rejects a backup from
before withdrawal and confirms that copying a claim cannot authorize dispatch.
With matching packet digests it also rejects substituted statements, switched
signatures and claim times before issue or at expiry.

The [bounded model](../../specs/README.md#proposed-registrar-rotation-and-journal-recovery)
covers one reference, one successor, two revisions and at most two claims.
The [approval replay](../../specs/mbt/roster-approval.ts) checks two elections
with distinct or repeated challenges. Restoring the custodian and the
reviewer’s trusted copy together can revive a withdrawn key or spend a
challenge twice. Who authorizes replacement, how to authenticate the latest
checkpoint and clock, and how to resolve conflicting copies or work already
sent to devices remain open.
