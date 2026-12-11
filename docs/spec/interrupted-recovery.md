# After a lost reply, can the voter start again?

A voter sends a signed ballot and the connection drops. The recorder might
already have accepted it. It might also have reserved a place and still be
waiting for a witness. Both situations can look like silence to the voter.

**Retry** sends the same signed bytes against the same saved history.
**Starting again** means preparing and signing a new ballot. No recovery
finding by itself authorizes that step. This design note separates the
[current voter page](../../ui/format2-voter/README.md#if-you-lose-your-connection)
from the open policy questions below.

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
   without the voter’s tracker. Independent review needs separately controlled
   custody, an authenticated delivery channel and a record of who collected
   each copy and when. Two downloads from the same operator cannot establish
   independence. A signed checkpoint alone cannot establish freshness.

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
Both checks use the same pins and saved packet. Every successful comparison
keeps the packet and opens review without a receipt or retry, even if the
second file shows the exact ballot.

| Comparison | How to handle it |
| --- | --- |
| Equal entries, or one history extends the other | Keep both findings. Displacement in either excludes the saved entry from both and from valid extensions of the longer one. The longer copy might itself be stale. |
| Fork at any position | Preserve both originals and the first differing position, even if both show an exact match before the fork. Open **Keep both records** and select **Save the first record** before closing the page. Neither length nor tracker agreement resolves a fork. |
| Second check fails | Keep the earlier finding. Obtain another copy. A failed comparison establishes no disagreement. |

The [Lean proofs](../../SafeVote/Format2/Pending.lean) distinguish an
ineligible credential at one checkpoint from a consumed revision in every
valid extension. The [signed cases](../../tests/pending-fixture.ts) include
a restored credential and a fork after an exact match.

## Before authorizing another ballot

These are proposed prerequisites for a recovery procedure. The rehearsal
does **not** implement an independent authorization service.

1. **Settle the record.** Resolve any fork through the election’s dispute
   process. Establish which branch the writer may extend. Preserve
   conflicting evidence even after a decision. Reconcile outstanding
   reservations and signer work with the active writer and independently
   retained state. A history export omits
   unfinished work. An [existing reservation](submission-wire.md#local-test-storage)
   can finish after the cutoff.
2. **Account for the old request.** Recover a recorded return or complete
   an exact pending request where possible. Otherwise require evidence that
   the old request cannot still be admitted. Displacement supplies that
   evidence only on the accepted branch. For an unused revision, even two
   matching copies can miss a delayed request. A procedure to retire it
   durably would need to cover retries, restarts and replacement writers.
3. **Check the voter and the rules.** Authenticate the voter and current
   credential independently. Apply the signed [replacement rule](08-lifecycle.md#84-replacement-and-channel-precedence).
   In the rehearsal an earlier unvoided ballot requires a recorded
   `void-earlier` reissue before another can be admitted. A key change
   never resets the revision. An election allowing only one ballot cannot
   admit a second one.
4. **Prevent a race.** Bind any approval to the election, voter, current
   credential, reviewed head and next permitted revision. At reservation,
   recheck those facts, the voting window, freeze and competing work under
   the writer lock. Consume approval once with that reservation. If the
   evidence has changed, stop and review again. Keep the original evidence
   available for appeal.

**Decisions still open.** Who may resolve conflicting histories and approve
a fresh ballot? What independent sources and freshness guarantees suffice?
How can a voter challenge a competing ballot or recover without the private
packet? How should an outstanding request be retired, and what remedy remains
if review outlasts voting? These choices need an explicit election policy,
privacy limits on case records and tests for delayed delivery and rollback.
