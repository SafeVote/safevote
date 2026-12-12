# After a lost reply, can the voter start again?

A voter sends a signed ballot and the connection drops. The recorder might
already have accepted it. It might also have reserved a place and still be
waiting for a witness. Both situations can look like silence to the voter.

**Retry** sends the same signed bytes against the same saved history.
**Starting again** means preparing and signing a new ballot. No recovery
finding by itself authorizes that step. This design note separates the
[current voter page](../../ui/format2-voter/README.md#if-you-lose-your-connection)
from the open policy questions below.

The [guarded terminal restart](../organizer.md#one-approved-restart) applies
before the first signature. It lets a reviewer authorize reopening the same
unused key once. If the voter has a saved submission, the terminal routes
them to keyless recovery before requesting approval. A fork still requires
preserving both histories and suspending further signing. The decision about
[a new ballot](#before-authorizing-another-ballot) remains separate.

## What to collect

1. Keep the original assignment, its separately supplied code and the browser’s
   site data private. The encrypted retry copy holds the signed ballot, tracker
   and expected history size and root. That size is the ballot’s expected
   position, starting at zero. Its *revision* counts ballots for this voter.
2. Confirm the definition pin and election code independently. **Check the
   record** uses those public codes to request a witnessed voting history.
   [Lean checks locally](submission-wire.md#check-an-interrupted-submission)
   that the history reaches the saved root and that the signed ballot and
   tracker were valid there. Keep the private packet off the review channel.
3. For a second view, an observer can [export a signed history](../hosting.md#export-a-retained-voting-history)
   without the voter’s tracker. The [offline handoff](../hosting.md#authenticate-an-observers-copy)
   authenticates the observer’s statement of where and when they collected
   those exact bytes. Provision the expected identity, source and allowed
   signing key independently. In the browser or voter terminal, obtain the
   [observer code](observer-history.md) from a separate trusted source.
   Open the signed `.svj` file with that code. A failed signature check
   stops the import. A plain `.sva` copy leaves its source unconfirmed.
   Keep the observer’s journal under separate control.
4. The browser and terminal [check the signed times](observer-history.md#check-recency)
   against the device clock. The collection time and a witness quorum must
   fall between 24 hours ago and five minutes ahead to qualify as recent.
   Compare the service history with the authenticated copy in either case.
   If the times fall outside the window, check the clock and request a newer
   copy. Preserve any disagreement. Recency cannot establish independence,
   rule out a later entry or authorize another ballot.

## What the evidence permits

The [voter session](../../ui/format2-voter/session.ts) applies these rules to
a single service check. **Keep** means preserve the encrypted retry copy. A
retry can still fail if another entry has advanced the recorder past the
saved head.

| Finding | What it establishes | Response on the voter page |
| --- | --- | --- |
| Exact entry and body at the saved position | The signed ballot was recorded there. A later key change may still affect the count. | Clear only the matching retry copy and offer the receipt. If clearing fails, withhold the receipt and allow another check. |
| History ends just before the position (`pending`) | The entry is absent from this copy. A reservation or a later commit may exist. | Keep. Check again or retry the identical request. |
| Position occupied, `unresolved` | Another entry took the position. The tracker is absent and this copy gives no conclusive reason why. | Keep. The page still offers an exact retry. Ask the organizer to investigate. |
| Position occupied, `seen` | The tracker appears somewhere, possibly later or under a different signature. | Keep for review. A tracker match alone cannot recover a receipt. |
| Position occupied, `changed` | The saved credential is ineligible at this checkpoint. A later change could restore it. | Keep for review. Check the credential history. |
| Position occupied, `displaced` | The tracker is absent and a different ballot used this voter’s revision. The saved entry cannot occur in any valid continuation of these entries. | Keep for review. Ask for an investigation of the competing ballot. |
| Timeout, unavailable or invalid history, or a copy too short to reach the saved position | No verified finding. A stale-head or voting-hours error also leaves the earlier attempt unresolved. | Keep. Seek a verifiable copy. |

A valid older copy can establish what it contains, even an exact match.
Absence from it cannot establish absence from the current record. Only the
[final tally](../disputes.md#check-a-format-2-receipt) settles whether a
recorded ballot counted in that result.

### Comparing two histories

After a verified non-exact service result, the voter can
[compare a second file locally](submission-wire.md#compare-two-histories-after-an-interrupted-submission).
The [voter terminal](../organizer.md#recover-a-saved-terminal-ballot)
offers the same comparison after a verified service check. The voter can read
a file or [fetch the signed observer bundle](../../scripts/dev/observer-delivery.ts)
over a separate mutually authenticated loopback channel. An independent
observer code identifies the expected signing key. On a fork the terminal
saves both original inputs together, retaining the observer signature when present. Both checks use the same pins and saved packet. Every successful comparison
keeps the packet and opens review without a receipt or retry, even if the
second file shows the exact ballot.

| Comparison | How to handle it |
| --- | --- |
| Equal entries, or one history extends the other | Keep both findings. Displacement in either excludes the saved entry from both and from valid extensions of the longer one. The longer copy might itself be stale. |
| Fork at any position | Preserve both originals and the first differing position, even if both show an exact match before the fork. In the browser, open **Keep both records** and select **Save the first record** before closing the page. Neither length nor tracker agreement resolves a fork. |
| Second check fails | Keep the earlier finding. Obtain another copy. A failed comparison establishes no disagreement. |

[Lean’s recovery proofs](../../SafeVote/Format2/PendingRecovery.lean) show why
the distinction matters. No single append-only history can extend both sides
of a fork. With compatible copies, displacement in either excludes the saved
entry from every verified extension of the longer list of entries. A
[credential change](../../SafeVote/Format2/Pending.lean) alone can be reversed.
The [signed examples](../../tests/pending-fixture.ts) exercise both cases.

## Before authorizing another ballot

**Proposal for a first rehearsal.** Limit this route to a voter whose saved
revision was consumed by a different ballot. Use the election’s existing
[`reissue` rule](08-lifecycle.md#84-replacement-and-channel-precedence).
Opening a case gives no permission to vote. Today the test registrar can
request a [prearranged key change](../../SafeVote/Format2/TestSetup.lean) for the
first test voter. The independent review below remains to be built.

### Who can establish what?

| Participant | Evidence required for this proposal |
| --- | --- |
| Voter | Locally check the saved packet against the service history and a separately obtained observer copy. Require compatible entries and `displaced` in at least one. Keep the original assignment, packet and both findings private. Ask for a review through an authenticated channel, identifying the two checkpoints by size and root. |
| Registrar | Verify the person’s eligibility against the approved roll and identify the handle through enrollment records. Confirm the voter controls the proposed new key. Explain that reissue would void **all** earlier ballots for that handle, even if the voter never completes another vote. Obtain explicit consent. |
| Independent reviewer | Obtain both named checkpoints directly from their custodians. Verify them under the approved pins. Require the writer’s current history to contain both exact entry lists as prefixes. Check that the disputed revision is the latest for this handle, remains unvoided and used the still-current credential. Require a decision on the disputed use under the election’s existing rules. |
| Recorder | Reconcile the active writer, current head, pending work, freeze and clock with independently retained records. Block approval on a missing or inconsistent copy, unfinished reservation or uncertain writer authority. |

The [paired report](submission-wire.md#compare-two-histories-after-an-interrupted-submission)
contains both sizes and roots. After a verified comparison, **Save checkpoint
references** writes just those pairs to a local file, service first and
observer copy second. Keep the file private. Even these references can
narrow down when someone voted. They identify which records to check and
carry no signatures of their own.

The voter’s local report cannot prove identity, who cast the competing
ballot or whether the observer is independent. The reviewer can verify that
the revision was used without receiving the voter’s private packet. The
reviewer cannot verify the private mismatch from a screenshot. If policy
requires proof of that mismatch, stop until a privacy-preserving review
procedure exists. Never request a voter’s signing key, retry key or choices.

**Other outcomes stay out of this route.** Recover an exact service result
normally. Investigate a tracker found elsewhere or an unexpected key change.
For missing or stale evidence, obtain another copy. Escalate a fork to the
election’s dispute authority and preserve both originals. No participant
may choose a branch merely because it is longer. With an unused revision,
even two matching histories can miss a delayed request. A stale-head refusal
doesn’t retire the signed ballot. Do not clear it, change its expected head
or authorize a different ballot on the strength of absence.

### Approve a key change once

1. Require the issuer and reviewer to sign the
   [`void-earlier` amendment](05-roll-credentials.md#54-roll-amendments)
   under the existing rules. Those signatures alone leave the recording
   position and approval expiry unspecified.
2. Have the registrar and independent reviewer approve the same private
   case record. Bind a unique case ID to the election codes, handle, disputed
   revision, both source checkpoints, exact reviewed head (size and root),
   current and new credential IDs, hash of the exact signed amendment,
   writer generation and expiry. Preserve both decisions and the sources
   privately. Check the case approval on every route that can submit this
   amendment, including after a restart.
3. Under the recording lock, recheck the approved facts, active authority,
   absence of pending work, clock and freeze. Consume the approval exactly
   once with reservation of those same amendment bytes and credential.
   On a changed head, key, writer or expired approval, refuse a new
   reservation and require fresh review. After interruption, check the
   [commit and acknowledgment](#if-the-recorder-stops-during-the-key-change)
   before resuming. A missing or contradictory decision stops recovery.
   A delayed copy of the old ballot cannot consume the same revision twice,
   even if someone sends it against a newer head.
4. Provide a new assignment and separately authenticated code only after
   the [witnessed reissue](submission-wire.md#one-witnessed-credential-reissue)
   verifies, the independent journal acknowledges it and the retained
   history includes it.
   Keep the original evidence available for appeal. The voter reviews and
   signs a fresh ballot under the new key through ordinary intake. If the
   disputed revision was 1, the next revision is 2. Changing a key never
   resets that number. The case approval cannot reserve or count a vote.

A manual poll needs a trusted clock to enforce approval expiry. That clock
check belongs to the proposed approval process. Ordinary manual intake has
no scheduled cutoff. If an amendment is pending, resolve it first and retry
freeze at the updated head. A lookup after freeze reads a retained result.
It cannot call intake again.

### When two cases name the same ballot

Suppose the office opens two cases for one disputed revision. The first
recorded key change makes the second review stale. The model also tests
the recorder against a second approval at the new head for the original
dispute. The [independent reviewer](#who-can-establish-what) should already
refuse it because the original ballot is void and its credential has changed.

The [two-case model](../../specs/README.md#two-cases-for-one-voter) tests a
proposed rule. In the same independent journal operation that reserves
the change, record the winning case against the election, voter handle
and disputed revision. Require that case ID as well as the exact
approved bytes for a private result lookup. A second case cannot reuse
the result or reserve another change for that revision. A later ballot
revision can receive its own review.

**Preview only.** The [local rehearsal](../../scripts/rehearse-displacement.ts)
keeps both decision digests under distinct case IDs in the election’s
reservation journal. A unique constraint permits only one spent case
per handle and disputed revision. The supervisor must authenticate which
case belongs to the claimant. The private lookup requires that exact
spent review and the original active writer with no outstanding reservation.
It checks the acknowledged head against the retained history and uses Lean
to verify the original amendment and witness note again. The result must
match the retained extension byte for byte, even after later entries.
This preview stops at freeze and has no public lookup route.

### If the replacement key is lost before the next ballot

Case A voids revision 1. After acknowledgment the voter loses the new
key. The next ballot still needs revision 2. Looking up A returns the
verified result, never a private key. In the [two-case model](../../specs/displacement-cases.qnt),
`sameRevisionTest` shows that neither A nor a new case B can spend another
approval for revision 1. The journal cannot observe key loss.

The election authority could consider two options. The rehearsal implements neither.

* **Stop remote recovery.** Preserve the appeal evidence. Without another
  permitted voting channel, the voter may have no ballot counted.
* **Review a separate key change.** A [roll amendment](05-roll-credentials.md#54-roll-amendments)
  with reason `lost` and effect `keep-earlier` could rotate the key without
  [undoing the earlier void](../../SafeVote/Format2/RollHistory.lean)
  or granting another ballot. A false report could divert the voter’s next
  ballot. Consider independent identity and key checks, fresh consent,
  limits on repeated changes and approval tied to the current key and head.

A signed request may still be in flight. Any rotation would need to
recheck pending work, head, freeze and time under the recording lock.
If another ballot has arrived, `keep-earlier` leaves it in place. Preserve
the evidence and review that use separately.

### Rehearse one reservation

The [local rehearsal](../../scripts/rehearse-displacement.ts) processes one
review at a time on the original writer. The primary can use SQLite or PostgreSQL.
Both keep the approval and reservation together in a separate SQLite
database. The supervisor supplies authenticated registrar and reviewer
decisions on the same case digest, a displacement finding and a trusted
clock. Lean checks that both signed histories are
prefixes of the retained record and verifies the exact `void-earlier`
amendment and new credential. Eligibility, consent, the ruling on the
disputed revision and the independence of the sources remain external.

Under the recorder lock, one transaction spends the approval and saves
the exact pending request in the independent reservation database. The
primary commits next. If only the first commit survives, the case stays
spent and recovery stops. The reservation call stops before signing. It grants
no new ballot, handles no successor decision and cannot detect rollback
of all copies together.

For a scheduled poll, the independent approval and spend times must not
precede the clock value confirmed by both stores. The spend must also be
at least as late as the recorder’s last check under lock. A slow clock
cannot backdate a decision after the recorder has observed closing.
These checks still require a trusted clock.

After `make poll-cli`, run the following checks.

- [`node tests/test_displacement_reservation.ts`](../../tests/test_displacement_reservation.ts)
  races two callers on a manual poll, kills the writer on both sides of
  the independent commit and checks the spent record after fencing.
- [`node tests/test_displacement_window.ts`](../../tests/test_displacement_window.ts)
  checks expiry before closing, cutoff between checks and restoration of an
  older primary with the same history. It also stops the writer just after
  the primary commits at second 199. At closing (200) the exact
  request remains pending without a witness signature and the approval
  stays spent. This timing test uses the same signed opening twice and
  assumes the review outcome.
- For [PostgreSQL](../../deploy/postgres/test-displacement-window.ts), run
  `./deploy/test-postgres.sh deploy/postgres/test-displacement-window.ts`
  with the [local server tools](../hosting.md#reproduce-without-a-cloud-account).
  Lean checks the database time under lock before the supervisor compares
  its own clock. A forced commit failure leaves the approval spent and
  the primary without a slot. Reopening refuses another reservation.
- With the [model dependencies](../../specs/README.md) installed, run
  `node specs/mbt/displacement-cases.ts` and
  `./deploy/test-postgres.sh deploy/postgres/test-displacement-cases.ts`.
  The tests use signed examples to finish the winning reservation,
  interrupt acknowledgment and check both cases after restart. They
  supply the review decisions, including a deliberately redundant
  approval of the same dispute at the later head.

### If the recorder stops during the key change

The [guarded recorder](../recovery.md#guarded-intake-rehearsal) saves the
first Lean-verified witness note in the reservation journal, commits the
extension in the primary and then acknowledges it in the journal. The
[SQLite](../../tests/test_custody_dispatch.ts) and
[PostgreSQL](../../deploy/postgres/test-custody-dispatch.ts) tests interrupt
the acknowledgment. The [preview lookup](#when-two-cases-name-the-same-ballot)
exercises the original writer while intake remains open. The wider
recovery policy below remains a proposal.

| What survived | What the proposal permits |
| --- | --- |
| Both stores show the same pending reservation and prior head, before signer setup | With the matching record of approval use, finish only that reservation. |
| A [supervised signer checkpoint](../recovery.md#resume-an-admission-signature) exists but the journal has no complete note | The active writer can reuse verified signatures at the original time. Stop on missing or inconsistent signer state or a grant with no verified reply. |
| Both stores still show that reservation and the journal has saved a note | The original active writer can recheck and reuse only that note. No promotion or new witness call. |
| The primary committed the extension but the journal still shows the reservation | Withhold the result. Block another ballot, freeze and promotion. Ordinary startup stops here, even if the caller has the exact request. |
| The journal acknowledged the verified extension but the reply was lost | Check the active writer and matching case, then return the retained result without signing or reserving again. |

**If the primary committed without acknowledgment**, keep intake stopped
after restart. The [guarded append recovery helper](../../remote/format2/recover-ack.ts)
requires the original snapshot of the pending reservation, the same active
writer, journal identity and election pins. Scheduled clock records must
agree. A freeze, later entry, unfinished primary slot or close journal row
blocks reconciliation.

Lean must verify exactly one witnessed extension of the prior head for
the reserved position, payload and credential. The committed note, next
head and digests of both complete SVA1 packets must match the saved
journal evidence. The retained history must match the exact prior history
or, after an interrupted reconciliation, the exact committed extension.
Before acknowledging the unchanged reservation, the helper ensures that
the independent store holds both consecutive histories, including their
exact witness notes. A retry after a lost reply requires the original
pending snapshot. The
[stopped-poll command](../../scripts/acknowledge-recording.ts) reads a
still-pending snapshot for the original writer. It cannot recreate one
after acknowledgment.

This storage operation neither signs nor releases a result. Under the
proposal, check the spent approval and writer generation before invoking
it. Recheck both and the acknowledged result at a separate private lookup.
If the writer has been fenced or the copies disagree, keep the case paused.

### If the writer changes after reservation

Before reservation, a change of writer requires fresh review. Once the
recorder reserves the amendment, the approval is spent. Only the pending
request can pass to a successor, and only **before the reservation journal
records a signer checkpoint or a witness note**. Either blocks promotion
even if the primary transaction rolled back. The handoff grants no extra
voting time.

1. **Stop the outgoing writer.** Record the fence durably with the
   independent authority. Until it confirms a successor, neither writer can
   finish the amendment or return a case result. A restart preserves this
   pause.
2. **Reconcile the pending case.** Check the private journal’s record of
   the approval’s use against the [independent reservation journal](../recovery.md#independent-reservation-journal)
   and the recorder. Require the same case, election, reviewed head, position,
   exact signed amendment and replacement credential. Even a backup with the
   same root and clock can lack the reservation. If a copy is missing,
   conflicts or shows an unused approval, stop.
3. **Authorize one successor.** Preserve the original approval and its
   writer generation. Record the successor separately against the same
   pending reservation. Recheck current authority at completion and on
   every subsequent lookup, including after restart. A delayed request
   from the former writer must fail even if its bytes match. Once the journal
   acknowledges the commit, the only remaining case operation is to return
   the verified result.

The [Quint model](../../specs/displacement-approval.qnt) covers one disputed
revision and one writer change while the amendment is pending. It assumes
authenticated participants, independently durable evidence and an effective
fence. It takes the finding and both review decisions as inputs, treats
freeze as one step and ends the fresh ballot path at reservation. It
distinguishes primary commit from independent acknowledgment. A separate
handoff model checks a backup that still shows the approval as spent but
lacks a later signer checkpoint, saved witness note or successor authorization.
It models the presence of these records and assumes the independent copy
survives. It abstracts the signing operations themselves. The
[model checks](../../specs/README.md#proposed-approval-after-displacement)
do not establish recovery if all copies roll back together. This proposal
has no live approval or handoff endpoint.

### Check a stopped copy after reservation

The [offline rehearsal](../../scripts/check-displacement.ts) starts after
two reviewers have approved a case and the writer has spent that approval.
It takes the reviewed digest, timely use, original writer and any recorded
successor as independent inputs. The [test](../../tests/test_displacement.ts)
uses a signed replacement that voids earlier ballots.

The check compares a stopped SQLite recorder with the original reservation
journal and retained history. A backup can have the right root and clock
and still lack the pending slot. Lean rechecks the exact amendment and
replacement credential. The original writer must be fenced or the recorded
successor must match the journal. A signer checkpoint or saved witness
reply blocks this transfer path. The check changes no state and grants no
authority. It cannot recover a missing review, prove timely use or detect
rollback of all independent evidence.

The [stopped PostgreSQL handover](../../deploy/postgres/test-displacement-handoff.ts) interrupts the primary commit after the independent approval is spent. It checks the missing-slot stop, fences the original writer, and supplies separate authorization for the matching successor reservation. After acknowledgment, the claimant can look up the result. The rehearsal creates no new approval.

### Deadline and failure cases

For a scheduled poll the amendment and fresh ballot each need their **own**
[on-time reservation](submission-wire.md#check-a-clock-observation), at or
after opening and strictly before closing. An approval expires no later
than closing. A manual poll still requires an explicit approval expiry and
open intake. A timely reservation can finish after the deadline. It gives
no time extension for the next operation.

For example, with a closing second of 200, a reissue reserved at 199 can
finish at 201. It voids earlier ballots. A fresh ballot first submitted at
201 cannot be reserved. Explain this risk before consent. Preserve the case
for appeal if time runs out.

**Checks before enabling this route.** Race two uses of one approval,
interrupt the reservation and restore an older decision journal. Restart
between the primary commit and acknowledgment, and again after retaining
the new tip. Check that a fenced writer cannot acknowledge either case.
Restart between fencing and promotion. Check that only the successor can
finish the same amendment and that the retired writer cannot retrieve its result.
Replay the old ballot before and after reissue, advance the head during
review and exercise both sides of the deadline. Include a fork after a
common ballot and an old credential restored while a delayed request is
still possible.

**Decisions still open.** The election authority would have to designate
independent reviewers and a dispute process, set proof and appeal standards,
and specify how long to retain private evidence. Lost packets, unresolved
requests, forks and late remedies need separate procedures. This proposal
does not change eligibility, the signed replacement policy or the count.
