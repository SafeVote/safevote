# Choices outside the current election profile

The signed definition tells a voter which rules apply. The running profile supports the integer suite, binary marks and encrypted sums. Its [registry](rule-registry-coverage.md) and [signed elections](../measurements/rule-blank-column/README.md) exercise that path. This page covers alternatives in the [draft registry](04-definition-policy.md#412-declared-choices). Its [registration requirements](04-definition-policy.md#414-what-may-be-registered) call for evidence that a checker can accept an honest record and detect a departure.

## RULE-02 finish checklist

The [scope at ced441bc](https://github.com/SafeVote/safevote/blob/ced441bc43757db9cd63d4103c92a8658ce0d6951f29fa756898633788dc6788/docs/spec/draft-choice-evidence.md) fixes the examples for this item. Keep the [83 definition cases](../../tests/test_rule_registry.ts), [open ballot example](file-exports.md#svu1-transport), [hosted challenge](../../tests/format2-browser-voter.ts) and [timed inclusion check](device-inclusion.md) passing. The table records what closes each case. For each case, record the expected result and exact refusal before testing. Link the passing example and refusal in the same row. One signed election can cover several rows.

| Case | Evidence that closes it |
| --- | --- |
| Independent draft challenge · Done | The [separate checker](../../tests/test_challenge_checker.ts) reports `matched` for the archived example. Changing the committed tracker or signing statement yields `draft-mismatch` internally and no selection on stdout. The [two-process test](../../tests/test_draft_challenge.ts) checks Yes, No and blank, observes zero signing calls for a challenged draft and signs a freshly sealed ballot. |
| P-384 · Done | The [paired counts](#paired-sum-counts) verify admission, selection and a signed final tally under both suites. Exchanging their counts gives `row.id`. Rebinding the ID gives `row.signature`. |
| Standalone WebAuthn ballot signature · Done | The [fresh Chromium run](../../tests/test_witnessed_platform.ts) enrolls a replacement key, admits its ballot and refuses a genuine assertion for a different tracker with `credential.webauthn`. The [final tally check](../../tests/platform-tally.ts) matches the admission checkpoint and finds the same tracker counted once. |
| Three write-in modes | The [open election](../../tests/test_open_tally.ts) checks the published shuffle, guardian openings, signed reports and count. It refuses a signed change of name. The [registered election](../../tests/test_registered_tally.ts) counts a filed candidate with no text and refuses a signed column swap. Only the [counter case](#counter-write-ins) remains. |
| Eight voting variations | For each of `rcv`, `borda`, `range`, `cumulative`, `majority`, `super-majority`, `proportional` and `other`, pin a counting rule and demonstrate an accepted result and a refused alteration. Where a rule is unspecified, record the missing decision under [RULE-01](../open-work.md#rule-01) and pause that case. |
| Channel precedence · Done | The [office checker](../reconciliation.md#verify-the-office-records) matches both [signed counts](../../tests/private-canvass.ts) to the independently pinned priority order and private reviews. A changed order gives `definition.invalid`, an omitted earlier return gives `channel.inventory`, a ruling against the wrong voter gives `selection-mismatch`, the wrong reason gives `channel.ruling` and a contrary count gives `tally.group`. |
| Cure deadline · Done | The [signed example](../../tests/test_cure_deadline.ts) displays the deadline in English and Spanish. Native and Wasm both refuse changing 30 to 31 under the original definition pin with `row.body-digest`. The [authorized amendment](../../tests/test_cure_amendment.ts) changes the deadline through both required signatures. The office supplies evidence of when a correction arrived. |
| Preset · Done | The [signed definition](../../tests/test_preset_definition.ts) and [final count](../../tests/test_preset_tally.ts) accept changed retention dates and refuse a fixed replacement change with `definition.preset`. A missing or misplaced preset in the signed stream gives `log.fingerprint`. [RULE-08](../open-work.md#rule-08) covers jurisdictional endorsements. |

A pending decision leaves its case open. Move to a different case until the decision is recorded. The reserved identifiers below remain outside this checklist. New registry choices get a separate work ID.

## Paired sum counts

Run `make curve-rows-test` to replay the [signed counts](../../tests/CurveRows/FinalCount.lean).
The [fixture](../../tests/fixtures/curve-admission.txt) extends the test
at `a09a0592` through the count. The voter, officials and all definition
fields except the suite are identical across the two elections. The
[registered P-384 parameters](01-notation-suites.md#sv2-p384-sha512)
determine the binary sum path. This election uses no shuffle, readiness
proof or voter-entered text. The separate [curve decisions](../open-work.md#curve-05)
concern those features.

Both suites counted one ballot in the `ward` unit and `voter`
category. The canonical column totals were `[1, 0]`. Lean checked the [voting
and canvass closes](../../tests/CurveRows/Closes.lean) at positions 9 and
10 respectively, then the signed count at position 11. Both guardians
supplied a factor proof for each column against the root in the canvass
close. The final checkpoint extends the nine-entry checkpoint witnessed at
admission. Every case below returned the expected refusal.

| Change | Expected result |
| --- | --- |
| Exchange the signed counts between suites | `row.id` |
| Recompute that ID under the receiving election code | `row.signature` |
| Re-sign the totals as `[0, 1]` | `tally.combine` |
| Re-sign a count with an altered share proof | `proof.share` |
| Re-sign a count with one of the two required guardians missing | `tally.quorum` |
| Use the admission checkpoint for the final log | `log.root` |

## Counter write-ins

The [counter rule](06-ballot.md#67-write-ins-three-modes) allows opening names only when the write-in total could change the outcome. The answer depends on the election's counting rule. For example, if a write-in could tie the leader, the tie rule matters.

Before implementation, record one test election under [RULE-01](../open-work.md#rule-01) with its counting rule, treatment of ties and the exact condition for opening names. Fix the expected decision on each side of that condition. Leave this case pending until those answers are recorded.

For that election, verify the signed totals against the counted marks. When the result is settled, the record must preserve the sealed names. When names can affect the result, verify the separate shuffle and opening against the counted write-in slots. Keep a signed example with an inconsistent count or opening and its expected refusal. These examples finish the counter case. Further election policies get separate IDs.

## Open ballots, mix groups and shuffle proofs

**What a voter would see.** After voting ends, the guardians shuffle the ballots and publish the marks on each one. Choices in contests assigned to the same group can appear together. A distinctive combination of marks could identify a ballot to someone who knows those choices.

The contest declares `tally = open`, a mix-group token and `shuffle = tw-rows` together. The verifier must derive the units from the counted ballots and check every shuffle stage, guardian opening and cross-check of per-option totals. Unlinking an opened ballot from its voter depends on at least one honest mixer keeping its permutation secret and the encryption group remaining hard to break. A shuffle proof also relies on the commitment scheme during mixing and on the hash challenge. The [draft refusal codes](10-tally.md#102-the-open-path) include `tally.unit` for the wrong unit, `proof.shuffle` for an invalid stage, `tally.opened` for a wrong opening and `tally.cross-check` for a disagreement between the two counts.

The [SVU1 example](file-exports.md#svu1-transport) ties the counted inputs to the shuffle, openings and cross-check at the final checkpoint. [The export tests](../../tests/test_open_exports.ts) reproduce one Yes and one No. A separately signed shuffle over a superseded ballot gives `proof.shuffle`. The [district cases](../../tests/OpenDistricts.lean) cover natural and merged units. The [guardian checks](../../tests/OpenRow.lean) refuse a damaged signature with `row.signature`.

The offline export commands use the open integer preview. The ordinary voter profile supports encrypted sums. Its [definition test](../../tests/test_rule_registry.ts) still returns `class.unsupported` for open/group/shuffle so a voter cannot seal a ballot against an unsupported definition.

## Checking from another device

**What a voter would see.** Enter the tracker on a second device to check whether the witnessed record includes the ballot. For a challenged draft, the second device can use its disclosed seed to check the marks before that draft is discarded. A cast ballot keeps its marks secret.

The declared method is `second-device`. The separate `check` field specifies the window in seconds and maximum number of downloads for that tracker. Comparing records requires an independently trusted verifier, a trusted checkpoint and access to its inclusion evidence. The service can fail to answer within its window. The voter reports that outcome as `not-included`. A challenged draft that recomputes differently gives `draft-mismatch`. These are [report outcomes](11-cast-as-intended.md#114-check-reports-and-test-mode). An office receives a report as an allegation and applies its declared mismatch policy.

The [receipt cases](../../tests/format2-receipt-cases.ts) establish inclusion and final disposition from a supplied signed record and exercise an absent tracker, a different election code and a changed count. The [definition vectors](../../tests/test_rule_registry.ts) exercise the second-device method alone and alongside the draft check in both orders, each with a 60-second window and two downloads. Each returns `class.unsupported`. The [voter session](../../ui/draft/test-session.ts) explains the declaration in English and Spanish and keeps sealing disabled. The [hosted draft check](../../tests/format2-browser-voter.ts) now recomputes and discards the draft on the same device.

The [isolated inclusion service](device-inclusion.md) accepts all three method lists. A separate checker fetches the witnessed history and verifies the receipt independently. The [signed cases](../../tests/test_device_inclusion.ts) reject a different revision with `row.id` and a missing tracker with `row.missing`. The [store tests](../../tests/test_device_store.ts) cover expiry and exhaustion. A [separate draft checker](independent-challenge.md) recomputes the disclosed draft after the original signing review has been discarded. [Cast-as-intended contract](11-cast-as-intended.md)

## Other declared alternatives

| Choice | What a voter would see and who or what it depends on | Available evidence and remaining check |
| --- | --- | --- |
| P-384 election suite | The ballot uses elliptic-curve encryption. Guardians keep their key shares apart. Secrecy also depends on the difficulty of discrete logarithms on the curve. | The [draft replay](signed-row-coverage.md#two-witnessed-histories) verifies a witnessed first ballot and rejects a substituted suite. The ordinary reader gives `class.unsupported`. The [ballot tests](ballot-proof-coverage.md) check six shapes and the [recount measurements](../measurements/curve-recount.md) exercise public openings. The [paired counts](#paired-sum-counts) include the final tally for the same ballot. [Curve decisions](../open-work.md#curve-05) |
| Standalone WebAuthn voter credential | An authenticator signs the ballot. The signature depends on its P-256 key, its approved election origin and the signed challenge. | The [signed election](webauthn-ballot-preview.md#witnessed-admission) begins with a hybrid key on the roll. After an approved replacement the platform key signs the ballot on its own. A [platform-only credential list](../../tests/test_rule_registry.ts) still yields `definition.registry`. |
| Filed write-in, write-in counter, opened write-in | A filed name appears as an option. With a counter, the public sees how many write-ins were cast and the guardians open the shuffled text if those votes could affect the outcome. Under open tally the text appears with the ballot and can identify it. | The [pinned declarations](../../tests/test_rule_registry.ts) distinguish the supported registered policy from the two text modes in the ordinary sum reader. The [threshold opening test](../../tests/WriteInOpening.lean) recovers a supplied slot and checks `tally.opened`. The separate [open tally command](10-tally.md#combined-integer-preview) accepts an encrypted write-in and checks its count. The [registered count](../../tests/test_registered_tally.ts) binds a filed name to its column. The counter still needs a signed example. [Write-in contract](06-ballot.md#67-write-ins-three-modes) |
| Rankings, scores and counting rules | A ranked ballot records an order. A scored ballot may give an option several marks. The election must state how those marks determine the result. | The [definition examples](../../tests/test_rule_registry.ts) refuse all eight schema variations beyond the running three with `class.unsupported`. These are `rcv`, `borda`, `range`, `cumulative`, `majority`, `super-majority`, `proportional` and `other`. The [running selection-limit tests](../../tests/test_rule_mark_limit.ts) cover binary marks. A new variation needs its own counting rule and signed positive and refusal records. Values listed in the schema alone do not supply a counting algorithm. |
| Channel precedence | The office needs the complete inventory and reviews to establish which channel won. | The [ordinary profile](../../tests/test_rule_registry.ts) refuses nonempty precedence with `class.unsupported`. The [offline channel profile](../reconciliation.md#check-a-signed-election) checks the declared order through both amendments and the final tally. |
| Policy preset | The election follows a published set of rules. A reviewer checks its digest with the publisher. | The [signed example](04-definition-policy.md#check-a-signed-election-against-a-preset) shows which dates the office chose and which rule the preset fixed. |

Reserved identifiers have no positive election contract. These include the hash-only shuffle, mailed codes and the deniable second-device method. The [rule table](04-definition-policy.md#414-what-may-be-registered) explains what must be supplied before a reserved choice can be registered.
