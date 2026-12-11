# Signed rows in the Format 2 test profile

The [type registry](02-encoding.md#25-body-types) names the signer for each row. The table traces each supported row from the pinned test election to its signature check. Some vectors invoke the deployed Lean row check directly to isolate a role or quorum. The linked tests identify which controls replay a complete witnessed packet.

| Signed row | Authority and record check | Passing, changed-signature and wrong-signer evidence |
| --- | --- | --- |
| `ceremony-commit` | Guardian row key, `Ceremony.replay` | Witnessed opening, both changes reach `ceremony.signature`. [Opening vectors](../../tests/opening-signatures.ts) |
| `ceremony-share` | Sending guardian's row key, `Ceremony.replay` | Witnessed opening, both changes reach `ceremony.signature`. [Opening vectors](../../tests/opening-signatures.ts) |
| `ceremony-final` | Guardian record key, `Ceremony.replay` | Witnessed opening, both changes reach `ceremony.signature`. [Opening vectors](../../tests/opening-signatures.ts) |
| `lock` | Issuer and reviewer record keys, `ElectionLock.verify` | Witnessed opening with the reviewer signature changed or made by a different record key reaches `lock.signature`. [Opening vectors](../../tests/opening-signatures.ts) |
| `readiness` | Indexed guardian row key, `ReadinessRow.verifyAt` | Witnessed opening, both changes reach `row.signature`. [Opening vectors](../../tests/opening-signatures.ts) |
| `zero-report` | Indexed canvass row keys at threshold, `ZeroReport.verifyAt` | Witnessed opening, both changes to a quorum member's signature reach `row.signature`. [Opening vectors](../../tests/opening-signatures.ts) |
| `ballot-header` | Current hybrid voter credential, `SignedBallot.verify` through submission validation | A submitted candidate on a witnessed prefix reaches `ballot.signature` for a changed signature and for a different voter key signing the same review. [Submission vectors](../../tests/test_submission.ts) |
| `roll-amend` | Issuer and reviewer row keys, `RollAmendment.verifyAll` | A valid replacement passes. A damaged signature component and swapped issuer/reviewer keys give `amend.signature`. [Roll amendment vectors](../../tests/RollAmendment.lean) |
| `definition-amend` | Issuer and reviewer record keys, `DefinitionTimeline` calls `DefinitionAmendment.verifyWith` | A valid amendment passes. A changed reviewer signature and a signature from a different authority give `amend.signature`. [Definition amendment vectors](../../tests/DefinitionAmendment.lean) |
| `decision` | Indexed canvass row key, `Lifecycle.schedule` calls `Decision.verifyWith` | Rejected, cured and withdrawn decisions pass. Substituting another decision's signature or using the wrong key gives `decision.signature`. [Decision vectors](../../tests/Decision.lean), [lifecycle replay](../../tests/Lifecycle.lean) |
| `close-row` | Witness record quorum for voting, canvass record quorum for canvass, `Lifecycle` calls `Close.verifyWith` | Both valid closes pass. A one-bit change or wrong role key gives `close.quorum` for each. The canvass wrong-key control swaps keys in the row verifier's authority block. [Close vectors](../../tests/Close.lean) |
| `count-row` (sum) | Indexed canvass record quorum, `Tally` calls `CountRow.verifyWith` | A valid count passes. A changed member signature gives `row.signature` at the row check. An independently witnessed tally signed by the wrong role gives the same refusal. [Count vectors](../../tests/CountRow.lean), [tally replay](../../tests/Tally.lean) |
| `check-report` | The pinned definition’s intake row key | `CheckReport.verifyAt` binds the report to its election code and exact entry at the supplied log position. All three outcomes pass. A damaged signature, an enrolled witness signing as intake and a signature under the refusal context fail with `row.signature`. [Signed report cases](../../tests/CheckReport.lean) |

The opening controls keep the row ID, sign the original statement under the original context, and update both the body digest and the witnessed checkpoint. Simply replacing the body would stop at `row.body-digest`. The submission controls likewise rebind the body digest. Run `node tests/test_opening.ts` and `node tests/test_submission.ts` with the built verifier. The compiled Lean cases run under `make signed-ballot-test`.

The [test results export](results-export-preview.md) verifies a detached version-one `export-row` against the tally’s pinned canvass quorum and reproduced NIST results file. A fresh election signs the row. A wrong key or repeated signer gives `export.signature`, and a different signed file digest gives `export.mismatch`. [Signed vectors](../../tests/test_results_export.ts)

## Remaining draft types

| Signed type | Authority required by the draft | Missing record check or vector |
| --- | --- | --- |
| `affidavit-commit` | The voter credential shared by the referenced ballot and the witnessed position. | [Affidavit replay](05-roll-credentials.md#checking-a-witnessed-affidavit) accepts both hybrid credential types. The [signed controls](../../tests/test_affidavit_commit.ts) include a changed commitment and time, a second enrolled voter’s signature and a ballot signature domain. A cross-key attachment after reissue gives `class.unsupported`. |
| `mix-row`, `open-row` | Mixing or opening guardian | [Signed stages and factors](../../tests/OpenRow.lean) and [witnessed placement](../../tests/WitnessedMix.lean) cover a contiguous unit after canvass. Derive the unit from counted inputs, verify the shuffle and check all openings. |
| `ballots-row` | Canvass member | The [signed reports](../../tests/BallotsRow.lean) cover all ordered audit IDs of a supplied final stage. Check witnessed placement and compare every reported plaintext with its verified opening. |
| Open-path `count-row` | Canvass quorum | [Signature controls](../../tests/OpenCountRow.lean) cover the open-path fields, quorum, key roles and signature domains. Verify placement and fingerprints, recompute the count and reconcile the sum path. |
| `export-row` | Canvass quorum | Witnessed placement of an export entry and coverage of other export kinds. |
| `received`, `refusal` | Intake | Signed off-log replies under §7.5 and §11.5. A witnessed checkpoint authenticates a different statement. |

**Platform voter credentials.** The current credential reader accepts the two hybrid types. An allowed `webauthn-es256` credential returns `class.unsupported`; a disallowed type returns `credential.type`. The [developer preview](webauthn-ballot-preview.md) accepts two virtual-authenticator credentials under independently supplied RP policy and rejects signed bad assertions with `credential.webauthn`. Ordinary record replay still requires the definition to authenticate that policy, enrollment of the real credential, and a witnessed ballot that reaches the assertion check. [Credential rules](05-roll-credentials.md#53-voter-credential-types), [credential tests](../../tests/Credential.lean)
