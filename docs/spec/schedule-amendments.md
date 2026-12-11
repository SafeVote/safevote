# Review a signed extension of voting hours

A voter or observer with the original definition pin and election code can check a closing-time extension on a received, witnessed history. The test-mode command authenticates the entire SVA1 and prints a JSON notice for each extension. The election code stays the same. Run both checks on the same file and compare their reported size and root.

```sh
.lake/build/bin/safevote review-schedule test PIN CODE < admissions.sva
.lake/build/bin/safevote verify-admissions test PIN CODE < admissions.sva
```

The preview review accepts a scheduled election and a narrow kind of amendment. The issuer and reviewer named at the lock must both sign the successor version and its evidence reference. Apart from the required version link, only the closing second may change, and it must increase. The existing opening, contests and publication deadlines stay fixed. The new closing second must still fall within the signed retention schedule. An uncited extension, a shorter window, a changed opening, a manual schedule or a mixed amendment yields `class.unsupported` after the underlying admission checks. The [timeline verifier](../../SafeVote/Format2/DefinitionTimeline.lean) checks the original authorities, version chain, ballot states and witnessed log order. The [schedule reader](../../SafeVote/Format2/ScheduleReview.lean) checks the narrower profile.

## Worked history

For a lock at state 0 with voting hours **[100, 200)**, a signed example gives the following result.

| Log position | Authenticated event | Hours announced for that state |
| --- | --- | --- |
| 7 | First ballot, state 0 | Opens at 100, closes at 200. |
| 8 | Issuer and reviewer sign a state 1 extension citing “Rehearsal notice 12”. The checkpoint covers this entry. | Opening stays 100. The closing second for following entries becomes 250. |
| 9 | Second ballot, state 1 | Opens at 100, closes at 250. The earlier ballot still belongs to state 0. |

The notice reports the locked opening and close, each change’s position and state, the old and new close, and the kind, reference and optional SHA-256 of the cited evidence. Under the clock rule, a fresh reservation at 225 with a previous maximum of 199 fails under state 0 and passes the time check under state 1. That calculation requires a clock observation supplied separately. Neither ballot’s entry proves what second its reservation occurred. The [signed regression](../../tests/test_schedule_review.ts) checks both ballots, both decisions, the wrong signing authority and a correctly signed shortening.

## What the hosted poll does today

The organizer or another source can give the voter a copy of the public history to review offline with the original pins. A source could withhold a more recent checkpoint. The notice authenticates what the signers cited; it does not establish that the cited document is genuine or that a voter received the change before casting.

The scheduled recorder still uses the locked interval and refuses to open an amended history. The rehearsal has no operation to install a changed deadline into a running poll. Enabling one requires a checked transition at a particular witnessed head, handling of any pending reservation and freeze, durable agreement on the new window across restart, and a voter-facing notice before signing under the new state. Which officials may legally change voting hours is a separate election decision. [Recorder clock and cutoff](submission-wire.md#which-clock-decides-whether-a-ballot-is-on-time) · [Draft field and stage policy](04-definition-policy.md#410-what-may-change-and-when)
