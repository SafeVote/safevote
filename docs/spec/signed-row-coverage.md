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
| `ballot-header` | Current hybrid credential or [authorized platform replacement](webauthn-ballot-preview.md#witnessed-admission), checked by `SignedBallot.verify` | A submitted candidate on a witnessed prefix reaches `ballot.signature` for a changed signature and for a different voter key signing the same review. [Submission vectors](../../tests/test_submission.ts) |
| `affidavit-commit` | The voter credential shared by the referenced ballot and the witnessed position. | [Affidavit replay](05-roll-credentials.md#checking-a-witnessed-affidavit) accepts both hybrid credential types. The [signed controls](../../tests/test_affidavit_commit.ts) include a changed commitment and time, a second enrolled voter’s signature and a ballot signature domain. A cross-key attachment after reissue gives `class.unsupported`. |
| `roll-amend` | Issuer and reviewer row keys, `RollAmendment.verifyAll` | A valid replacement passes. A damaged signature component and swapped issuer/reviewer keys give `amend.signature`. [Roll amendment vectors](../../tests/RollAmendment.lean) |
| `definition-amend` | Issuer and reviewer record keys, `DefinitionTimeline` calls `DefinitionAmendment.verifyWith` | A valid amendment passes. A changed reviewer signature and a signature from a different authority give `amend.signature`. [Definition amendment vectors](../../tests/DefinitionAmendment.lean) |
| `decision` | Indexed canvass row key, `Lifecycle.schedule` calls `Decision.verifyWith` | Rejected, cured and withdrawn decisions pass. Substituting another decision's signature or using the wrong key gives `decision.signature`. [Decision vectors](../../tests/Decision.lean), [lifecycle replay](../../tests/Lifecycle.lean) |
| `close-row` | Witness record quorum for voting, canvass record quorum for canvass, `Lifecycle` calls `Close.verifyWith` | Both valid closes pass. A one-bit change or wrong role key gives `close.quorum` for each. The canvass wrong-key control swaps keys in the row verifier's authority block. [Close vectors](../../tests/Close.lean) |
| `count-row` (sum) | Indexed canvass record quorum, `Tally` calls `CountRow.verifyWith` | A valid count passes. A changed member signature gives `row.signature` at the row check. An independently witnessed tally signed by the wrong role gives the same refusal. [Count vectors](../../tests/CountRow.lean), [tally replay](../../tests/Tally.lean) |
| `received`, `refusal` (off-log) | Intake hybrid row key from the pinned election | `verify-intake-reply test DEFINITION_PIN ELECTION_CODE TYPE SUBJECT` reads the SVD1 history and reply body as two u32be-length-prefixed fields. The [Lean checker](../../SafeVote/Format2/IntakeReply.lean) authenticates the expected subject, election, type, version and signed fields. [Fixed signer and context controls](../../tests/test_intake_replies.ts) cover both replies. §3.2 supplies a signing context once the election code exists. A pre-lock refusal has no specified context. Times are the intake’s signed claims. Checking a claimed refusal or a missed deadline also requires the submission and election evidence. |
| `check-report` | The pinned definition’s intake row key | `CheckReport.verifyAt` binds the report to its election code and exact entry at the supplied log position. All three outcomes pass. A damaged signature, an enrolled witness signing as intake and a signature under the refusal context fail with `row.signature`. [Signed report cases](../../tests/CheckReport.lean) |
| `mix-row`, `open-row` | Distinct registered guardians in the [combined preview](10-tally.md#combined-integer-preview) | [Signature and factor checks](../../tests/OpenRow.lean), [signed shuffle proofs](../../tests/ShuffleTranscript.lean) and [substituted counted inputs](../../tests/WitnessedReports.lean). |
| `ballots-row` | Canvass member | [Audit IDs and signatures](../../tests/BallotsRow.lean), [verified openings](../../tests/OpenPlaintext.lean) and [witnessed order](../../tests/WitnessedReports.lean). |
| Open-path `count-row` | Canvass quorum | [Signature controls](../../tests/OpenCountRow.lean), [recomputed counts](../../tests/OpenTotals.lean), [fingerprints and both tally paths](../../tests/WitnessedReports.lean). |
| `export-row` | Canvass quorum over the election, kind and reproduced file digest. | [Results](../../tests/test_results_export.ts), [witnessed results](../../tests/test_witnessed_results_export.ts), [events and participation](../../tests/test_record_exports.ts), [CVRs and paper remakes](../../tests/test_open_exports.ts). Each kind checks a valid file and refuses altered bytes, an invalid signer set and incorrect witnessed placement. |

The opening controls keep the row ID, sign the original statement under the original context, and update both the body digest and the witnessed checkpoint. Simply replacing the body would stop at `row.body-digest`. The submission controls likewise rebind the body digest. Run `node tests/test_opening.ts` and `node tests/test_submission.ts` with the built verifier. The compiled Lean cases run under `make signed-ballot-test`.

## Platform credential coverage

The [witnessed admission test](../../tests/test_witnessed_platform.ts) verifies a hybrid-to-ES256 change and a ballot over its bound tracker. The same authenticator signs a different tracker for a separately witnessed negative control. Lean refuses it with `credential.webauthn`. A damaged witness signature gives `log.signature`. [Credential rules](05-roll-credentials.md#53-voter-credential-types), [roll controls](../../tests/RollEvidence.lean)

## Signed v1 fixtures by suite

[CODEC-03](../open-work.md#codec-03) uses the [body registry](02-encoding.md#25-body-types) and [suite registry](01-notation-suites.md#14-the-suite-registry) at `4d6f5845`. The table covers 20 signed types. The two paths for `count-row` have distinct encodings. Each integer example fixes the signed bytes, digest, statement ID and public fields where present. The executable checks link to those exact expectations. An authenticated row can be tested on its own, or as part of a complete election.

The last column lists rows a P-384 sum election can use under the draft. All 16 applicable types now have [authenticated examples under both suites](#replay-the-same-row-types-under-both-suites). Four types require the open path or the readiness base.

| Signed type | Retained integer example and replay | P-384 draft |
| --- | --- | --- |
| `ceremony-commit`, `ceremony-share`, `ceremony-final`, `lock` | [Open exchange](../../examples/sv2/exchange/open.svu), [entry and body spans](../../tests/fixtures/open-signed-rows.json), [full replay](../../tests/test_open_signed_rows.ts) | All four apply. [Signed curve share](../../tests/fixtures/curve-ceremony-share.txt), [guardian authentication and suite substitution](../../tests/CurveCeremonyShare.lean) |
| `ballot-header`, `roll-amend`, `close-row` | [Same exchange and witnessed positions](../../tests/fixtures/open-signed-rows.json), [full replay](../../tests/test_open_signed_rows.ts) | All three |
| `mix-row`, `open-row`, `ballots-row` | [Exchange after the closes](../../tests/fixtures/open-signed-rows.json), [full replay](../../tests/test_open_signed_rows.ts) | Open path unavailable |
| `count-row` | [Sum and open bodies](../../tests/AuthenticatedCountRows.lean) in the same exchange. Changing the path gives `row.public`. Swapping bodies gives `row.body-digest`. | Sum only |
| `readiness` | [Witnessed opening](../../tests/fixtures/witnessed-opening.txt), [fields 15 and 24](../../tests/ReadinessRow.lean) | Readiness base unavailable |
| `zero-report` | [Witnessed opening](../../tests/fixtures/witnessed-opening.txt), [fields 16 and 25](../../tests/ZeroReport.lean) | Yes |
| `definition-amend` | [Signed amendment](../../tests/fixtures/definition-amend.txt), [fields 5 and 6](../../tests/DefinitionAmendment.lean) | Yes |
| `decision` | [Closed record](../../tests/fixtures/closed.txt), [fields 39 and 44](../../tests/Decision.lean) | Yes |
| `affidavit-commit` | [Public admission history](../../tests/fixtures/affidavit-commit.txt), [last witnessed entry and commitment](../../tests/test_affidavit_commit.ts) | Yes |
| `export-row` | [Detached results export](../../tests/fixtures/results-export.bin), [signed file digest](../../tests/WireVectors/Rows.lean) | Results, participation and events |
| `check-report` | [Public intake example](../../tests/fixtures/check-report.txt), [authenticated draft mismatch at position zero](../../tests/CheckReport.lean) | Yes |
| `received`, `refusal` | [Signed replies](../../tests/fixtures/intake-replies.txt), [fields 4 and 5](../../tests/test_intake_replies.ts) | Both after the election context exists |

Field numbers start at zero. The affidavit and check report are public test captures made using the generators at `325c3f45`. The check report uses a synthetic one-entry log to test the intake signature and projection. Witnessed inclusion needs separate evidence. The intake replies go directly to the submitter. Their tests pin the signing input digest. There is no log projection for either reply.

Run `make test` to cover the table. For a focused replay, `make signed-ballot-test` checks the Lean row drivers, `make wire-vectors` checks the detached export, and `make verify-exchange` checks the signed exchange. After `make build`, run `node tests/test_affidavit_commit.ts` and `node tests/test_intake_replies.ts` for the remaining rows.

### Replay the same row types under both suites

Run `make curve-rows-test` with Node 24 and the pinned Lean toolchain.
The [manifest](../../tests/fixtures/curve-signed-rows.json) locates each
of the 32 examples by filename and line. For each logged row it gives
the entry and body lengths and SHA-256 digests, the statement ID and
the exact CBOR projection. Each off-log reply has a subject and a
signed body. The [independent reader](../../tests/test_curve_signed_rows.ts)
checks these values, the two suite inventories and canonical encodings.
Lean verifies the signatures.

The [generator](../../tests/generate-curve-rows.ts) uses the same public
authority roster in both [signed fixture sets](../../tests/fixtures/curve-rows.txt).
Their definitions select different suites. Lean [rebuilds both contexts](../../tests/CurveRows/Base.lean)
from the pinned bytes, checks the public keys and reproduces both election
codes. Each test first accepts the genuine row, then checks the wrong
context and a damaged signature. For logged rows the tests also check
the signature separately from the statement ID. The [guardian share pair](../../tests/fixtures/curve-ceremony-share.txt)
uses its own retained pre-lock definitions.

| Signed types | What the replay establishes |
| --- | --- |
| [Commitment](../../tests/CurveRows/Commit.lean), [share](../../tests/CurveCeremonyShare.lean), [final](../../tests/CurveRows/Final.lean) | Each guardian signs under the definition context. A newly signed commitment containing a changed proof response fails with `proof.guardian`. The final matches the specified record, share and joint key. |
| [Lock](../../tests/CurveRows/Lock.lean) | Both record signatures cover the definition, roll head and derived election code. A different expected code gives `lock.code`. |
| [Ballot header and affidavit](../../tests/CurveRows/Ballot.lean) | The same voter signs the header and a commitment naming that tracker. Both contest parts verify. Lean [reproduces the P-384 part](../../tests/CurveRows/Part.lean) from the public test seed and rejects an altered response with `proof.selection`. |
| [Roll and definition amendments](../../tests/CurveRows/Changes.lean) | Both officials authorize each statement. The replacement credential and successor definition match their respective digests. |
| [Decision and zero report](../../tests/CurveRows/Votes.lean) | The canvass signer authenticates the decision and the zero report covers the empty prefix. |
| [Close and export](../../tests/CurveRows/Results.lean) | The canvass quorum signs a close and an exact events-file digest. Removing the final newline gives `export.mismatch`. |
| [Sum count](../../tests/CurveRows/Count.lean) | The signed two-column contest with zero counted ballots has exactly the empty group list required by §10.1. |
| [Check report](../../tests/CurveRows/Check.lean), [received and refusal](../../tests/CurveRows/Intake.lean) | The intake key authenticates a draft mismatch, a promise and a refusal. Substituting the other election code invalidates both off-log signatures. |

The [version checks](../../tests/CurveRows/Versions.lean) run in both
contexts. A skippable v2 report preserves the next amendment's position.
A critical v2 amendment gives `row.unknown-critical`. Six duplicate-ID
cases per suite give `row.duplicate`, including skipped rows.

The signed ballot and zero-turnout count above are separate cases. Each
uses fixed roll and ceremony digests.

### Two witnessed histories

The [connected fixture](../../tests/fixtures/curve-admission.txt) follows one
voter through two elections. [Lean](../../tests/CurveRows/Admission.lean)
checks that the definitions differ only in their suite field. The voter,
guardians, officials and roll stay the same. Run `make curve-rows-test` to
replay both histories against the pinned bytes.

1. The two guardians each sign a commitment, a share delivery and a final.
   The [integer reader](../../SafeVote/Format2/Ceremony.lean) and
   [P-384 draft reader](../../SafeVote/Format2/CurveCeremony.lean) derive
   the public keys and ceremony digest from the six ordered rows. Their
   joint polynomial is `1 + x`. The two public shares correspond to scalars
   2 and 3. Exchanging the two histories gives `row.id`. Reversing the
   commitments gives `ceremony.incomplete`.
2. Both officials sign the lock over the definition pin, roll digest and
   resulting election code. The voter signs a ballot and an affidavit
   commitment referring to its tracker. Substituting the other election
   code at the lock gives `lock.code`. Recomputing the ballot ID under the
   other code leaves a signature that fails with `ballot.signature`.
3. The [membership checks](../../tests/CurveRows/Witness.lean) connect
   the enrolled credential and style to the signed header. The intake and
   witness sign a checkpoint over all nine entries. The ballot is at index
   seven. Changing the roll leaf, moving the ballot, cutting off the
   affidavit or substituting the witness key fails verification.

4. The [two closes](../../tests/CurveRows/Closes.lean) fix the voting and
   canvass prefixes. Under automatic acceptance, the registered voter's
   single ballot counts. Lean reconstructs the two ciphertext columns from
   the verified part, checks both guardians’ proofs and checks each total
   against the combined factors. The [final checkpoint](../../tests/CurveRows/FinalCount.lean)
   covers all twelve entries and extends the admission checkpoint.

The [generator](../../tests/generate-curve-rows.ts) takes `--admission` to
emit fresh examples. Signature randomness changes the bytes. The share
deliveries commit to synthetic packets. This test covers the public
transcript. Private delivery needs its own evidence. The
[paired counts](draft-choice-evidence.md#paired-sum-counts) include the
expected refusals for each independently signed control. The ordinary election reader
still refuses P-384 with `class.unsupported`.

### Definition and version boundaries

The [definition test](../../tests/DefinitionSuites.lean) accepts the integer rehearsal with its published pin. Replacing just the suite with `sv2-p384-sha512` fails at `row.body-digest` under that pin. With a new pin the reader recognizes P-384 and returns `class.unsupported`. A reserved P-521 identifier and an unknown suite both give `suite.unknown`. The [descriptor cases](../../tests/Format2Suite.lean) reject a parameter block from the other suite with `suite.params`. The [guardian-share test](../../tests/CurveCeremonyShare.lean) checks both suite directions before lock. It reconstructs each definition from the retained roster and hashes its canonical bytes into the suite-specific signing context. Replaying the other suite’s entry gives `row.id`. Even after substituting the expected ID, the other suite’s genuine signature gives `ceremony.signature`. This check authenticates a single share from its sender. The [connected replay](#two-witnessed-histories) also checks both deliveries in each witnessed history.

The [curve draft](01-notation-suites.md#14-the-suite-registry) permits `dl` columns on the sum path. Filed candidates use ordinary columns. The [first signed registered write-in profile](04-definition-policy.md#46-validity) uses integers. The open path and [readiness proof](09-guardians.md#95-readiness-and-the-zero-report) require a hash-to-group tag. A zero report only needs the canvass quorum and a ballot-free prefix. [Ranked counting](06-ballot.md#66-ranked-contests) needs the open path. Both `counter` and `open` write-ins require a text embedding. The [ciphertext registry](06-ballot.md#63-ciphertexts) reserves `commit` and `dl-lattice` with refusal `definition.registry`. The ordinary election reader stops at suite admission before evaluating a curve contest.

### Checking a curve definition

[Definition.readCurveDraft](../../SafeVote/Format2/Definition.lean) reads the pinned canonical bytes of a test definition. Its result carries the P-384 suite in its Lean type. [Lean proves](../../SafeVote/Format2/CurveDefinitionFacts.lean) that the pinned bytes contain the registered P-384 identifier. The integer election reader requires a different suite index. Both readers share the authority, policy, style and contest checks. The [contest size calculation](../../SafeVote/Format2/DefinitionRules.lean) uses the selected suite's element and scalar widths.

Run `lake env lean --run tests/CurveDefinition.lean` after `make build`. The [ten independently pinned cases](../../tests/CurveDefinition.lean) cover all nine combinations of three supported variations and three contest layouts, plus an explicit abstention. The [definition inventory](curve-definition-coverage.md) maps these cases and 36 draft-reader refusals to the choices in the registry. For each, the test checks the signed option order and rule summary and requires `class.unsupported` at ordinary election admission.

| Changed input to the draft reader | Expected result |
| --- | --- |
| Old pin or trailing data with a fresh pin | `row.body-digest` or `encoding.trailing`, respectively |
| Integer identifier or unregistered suite | `class.unsupported` or `suite.unknown`, respectively |
| Reserved or unknown cipher, unregistered shuffle or a contest with voter-supplied text | `definition.registry` |
| Open tally with `tw-rows`, ranked open contest, nonzero rank limit or ranked variation on a sum contest, or weighted marks | `class.unsupported` |
| Missing filed candidate or missing policy permission | `definition.invalid` |

These checks end at the definition. The signed-row tests above exercise the later checks individually.

| Entry | Unknown version | Duplicate statement ID |
| --- | --- | --- |
| Critical | [Version 2 roll amendment](../../tests/Authorities.lean) gives `row.unknown-critical` | [Two signatures for one ballot](../../tests/SignedBallot.lean) give `row.duplicate` in either order |
| Skippable | [Version 2 opening rows](../../tests/OpeningEvidence.lean) contribute no evidence. The intervening v1 row still counts. | [Repeating a v1 or skipped v2 row](../../tests/OpeningEvidence.lean) gives `row.duplicate` |
