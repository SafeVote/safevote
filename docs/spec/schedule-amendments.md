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

## Prepare a closing extension

For a test election with signed hours, the supervisor supplies the current witnessed SVA1 history, the proposed closing second and a reference to the official act. The [Lean draft](../../SafeVote/Format2/ScheduleDraft.lean) verifies the history under the original definition pin and election code. It constructs the successor from the current definition, advances the version, links its predecessor and changes the closing second. The same [extension rule](../../SafeVote/Format2/ScheduleReview.lean) governs preparation, installation and public review.

```sh
.lake/build/bin/safevote prepare-schedule-extension test PIN CODE < request.bin
.lake/build/bin/safevote assemble-schedule-extension test PIN CODE < signed-request.bin
```

Each field has a four-byte unsigned big-endian length prefix. Prepare takes the history, an eight-byte unsigned big-endian closing second and a plain UTF-8 reference of 1 to 256 bytes. Its JSON reply contains the successor `definition` and the `message` for both record signers, each in base64. Assemble takes the same three fields followed by two framed 19,629-byte signatures, issuer first and reviewer second. Lean checks the signed change against the locked authorities and returns `definition` and the signed `body` in base64.

The [supervisor adapter](../../remote/format2/schedule-draft.ts) checks that both definitions match and submits the signed pair to the proposal verifier. The [test authorities](../../remote/format2/authorities.ts) require explicit opt-in to sign amendments. Preparation leaves the voting window untouched. The recorder must still witness the append and the supervisor must activate the new hours. Run `node tests/test_schedule_draft.ts` after `make build` to exercise both commands and their refusals.

## What the hosted poll does today

The organizer or another source can give the voter a copy of the public history to review offline with the original pins. A source could withhold a more recent checkpoint. The notice authenticates what the signers cited; it does not establish that the cited document is genuine or that a voter received the change before casting.

A guarded SQLite or PostgreSQL recorder can install the first closing extension at an exact witnessed, unamended head. Its store-level `installSchedule` takes the signed amendment, successor definition and original supervised signer. The original interval governs the reservation. A competing pending slot, a frozen recorder, a different head or a new request outside those hours prevents installation. A timely pending reservation survives a restart and can complete later. The signer independently derives the checkpoint from its retained history and exact reserved bytes. Confirmation replays the new SVA1 in Lean and compares the original predecessor and installed successor in the independent prefix before returning. An exact retry after acknowledgment checks the stored note and history and returns the same receipt without new signatures. [Signed SQLite and PostgreSQL installation test](../../tests/test_schedule_install.ts)

## Activating the extension in a stopped rehearsal

Installing the witnessed amendment leaves intake stopped at that head. For the first closing extension, the operator can review its notice and supply the size and SHA-256 of the exact installed SVA1 to the store-level activation operation. There is no caller-supplied date or clock adjustment. The operation locks the original primary, authenticates the before/after histories and both amendment approvals in Lean, and checks the same predecessor, successor, witnessed note and acknowledged reservation against independent custody and prefix storage. The recorder must have no pending reservation or freeze. Both clock copies must agree. An exact retry at the installation head confirms the same activation.

On PostgreSQL the schema owner's separate connection commits the checked new SQL cutoff and the installation pin in one transaction. The restricted poll login has no grant to change either. On SQLite the operator opens the original private recorder file and commits the installation pin under its write lock. File ownership supplies the SQLite administrative boundary. Both use the existing custody authority and independent prefix. These operations require the schema with activation columns. Provision a fresh disposable recorder for this rehearsal. Existing handles must reopen. A reopened guarded store rechecks the signed extension, its pinned bytes in independent retention and the effective interval before admitting a following ballot.

In the worked history the amendment reserves at second 199 before the old cutoff. The retained high-water mark survives activation. At 225 the reopened recorder accepts the state 1 ballot. At 250 it refuses a fresh reservation and still refuses if the local clock subsequently reads 249. An operator can inspect the signed event even while intake is stopped; public review alone says nothing about whether this particular service has activated it. [Both store backends and signed inputs](../../tests/test_schedule_install.ts)

The guarded recorder can freeze the exact witnessed head once both retained clock readings reach the activated closing second. In the worked example, a freeze request at 225 returns `still-open`. A failure to write the retained freeze marker at 250 leaves the original custody intent in place. On restart the same writer can finish that freeze at the same head using the durable readings, even if its clock now reads 249. The supervisor binds its close ledger to that frozen head and obtains signed voting and canvass closes and a witnessed count. The test checks the amended canvass (SVC1) and final tally (SVX1) under the original pins. The city total includes one ballot from before the amendment and one from the extension. Reopening the same poll with the keys unavailable reproduces both packets byte for byte. [Guarded freeze and restart test](../../tests/test_schedule_install.ts)

The preview supports one extension in this path. The [hosted voter walkthrough](../../tests/test_voter_hours.ts) shows the original and revised deadlines before signing. Activation still requires the separate store-level authority. An independent copy of the latest state is still needed to detect a coherent rollback of every store. Which officials may legally change voting hours remains an election decision. [Recorder clock and cutoff](submission-wire.md#which-clock-decides-whether-a-ballot-is-on-time) · [Field and stage policy](04-definition-policy.md#410-what-may-change-and-when)
