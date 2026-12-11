# 14. Test-vector plan

## Existing checks

The [signed rehearsal](../../examples/sv2/rehearsal/) includes a final record,
the example’s definition pin and election code, and two receipts. Run `make verify` to check
that the first ballot was superseded and its replacement counted. The
[encoding examples](../../examples/sv2/encoding/) exercise the binary format.

The [nonce vectors](../../tests/Format2Nonce.lean) check exact preimages and
reduced scalars for both suites. Run `lake env lean --run tests/Format2Nonce.lean`
after `make build`. The [integer contest vectors](../../tests/ContestProof.lean)
cover part bytes, branch responses, challenge digests and tampered proofs.
A [two-contest fixture](../../tests/DraftBallot.lean) fixes the signing bytes
and tracker. The [signed fixture](../../tests/SignedBallot.lean) checks a
hybrid credential and rejects a signature under the wrong context.
The [lock fixture](../../tests/fixtures/lock.txt) includes the issuer and reviewer
record signatures and two successive checkpoints.

Run `make signed-ballot-test` for the [roll](../../tests/RollEvidence.lean),
[signed amendment](../../tests/RollAmendment.lean), [ceremony replay](../../tests/Ceremony.lean),
[closes](../../tests/Lifecycle.lean) and [integer tally](../../tests/Tally.lean).
The roll cases cover a personal path and full-roll audit.

The [two-of-three ceremony](../../tests/CeremonyThree.lean) checks all six
directions and a signed final statement with the wrong share key. The
[recipient test](../../tests/OpenedShare.lean) checks a supplied scalar
against the signed delivery and polynomial commitments. A test opener provides
the scalar. Private share transport, a standalone unit range proof and full
registry coverage remain open.

## Conformance plan

The table lists required coverage. Vectors must be synthetic and deterministic,
with randomness from a fixed seed ([§3.5](03-context-hashing.md#35-nonce-derivation)).
Each chapter needs conformant inputs a verifier MUST accept and single-fault
inputs for which it MUST return the exact [chapter 12](12-verification.md)
refusal code. The target is at least one negative vector per registered code.

| chapter | positive vectors | negative vectors (→ code) |
| --- | --- | --- |
| 1 suite | the suite object of `sv2-int4096-sha256` and of `sv2-p384-sha512`; for each, `h2s` of fixed fields; `h2g` of a fixed digest on the integer suite, and on the curve suite once its tag is fixed; on the curve suite a point with even y, one with odd y and the identity, each encoded and decoded | unknown suite id (`suite.unknown`); one altered parameter (`suite.params`); a value outside the subgroup, and a scalar equal to the order; on the curve suite an x that is not below p, an x on which no point lies, a first byte of `0x04` and an element of 48 bytes (each `suite.element`) |
| 2 encoding and rows | each of the four types; nested arrays; an optional present and absent; the id and the body digest of a signed and of an unsigned body; a log entry | non-shortest integer (`encoding.not-shortest`); indefinite length (`encoding.indefinite`); a map (`encoding.major-type`); a trailing byte (`encoding.trailing`); bad UTF-8 (`encoding.bad-utf8`); a control character (`encoding.control-char`); over-long token (`encoding.token`); a body with one element too many (`encoding.shape`); an unknown critical type (`row.unknown-critical`); an over-size entry, and a body one byte above the limit of its type (each `row.oversize`); an absent body (`row.missing`); an altered body (`row.body-digest`); an entry carrying another row's id (`row.id`); an entry whose `public` differs from its body (`row.public`); one statement logged twice with different signature bytes (`row.duplicate`) |
| 3 hashing | every label's hash over a known statement, with the exact bytes; the context chain; the nonce derivation; every derivation of §3.6 | a flipped field gives a different challenge (→ the proof's code) |
| 4 definition | a minimal valid definition; a long general-election definition; limited voting (two votes, three seats); cumulative voting; a third version with its two earlier versions served; a definition that follows a preset; the rule list of each of these definitions, as bytes ([§4.13](04-definition-policy.md)); a record with two amendments, one that corrects a name with effect `count` and one that drops an option with effect `void`, with ballots cast under each state | a dangling option reference, a duplicate id, `votesAllowed` of 0, an affiliation holding k guardians (each `definition.invalid`); an unknown ciphertext type, the reserved ciphertext type `commit` and the reserved shuffle type `hash-only` (each `definition.registry`); two contests of one mix group that name different shuffle types (`definition.invalid`); a limit over this verifier's bound (`limits.exceeded`); a ranked contest given to a core-class verifier (`class.unsupported`); an earlier version numbered two below its successor (`definition.history`); a policy that differs from its preset in a field the preset does not leave open (`definition.preset`); an amendment that names another version as `previous` (`amend.chain`); an amendment that replaces a witness key (`amend.field`); an amendment that gives `count` to a contest with a new option (`amend.contests`); a ballot built on state 0 after the first amendment (`ballot.state`) |
| 5 roll and credentials | a roll of three units, one of them empty; the proof of one unit's range; the `voter-hybrid-prf` key derived from a fixed `prf` output; `voter-hybrid` and `webauthn-es256` credentials; an amendment; a signature of each registry type over a fixed row, and a test vector of RFC 10073, Appendix E, converted to the fixed-width form | handles out of order (`roll.order`); a wrong root (`roll.root`); a leaf in another unit's range (`roll.range`); a disallowed credential type (`credential.type`); a bad WebAuthn assertion (`credential.webauthn`); an amendment signed by the issuer alone, one whose reviewer signature has the ECDSA part of another row, and one signed with a three-part signature cut to its first two parts (each `amend.signature`); an amendment naming a credential that is no longer current (`amend.credential`); `void-earlier` under `replacement: none` (`amend.effect`) |
| 6 ballot | vote-for-one; vote-for-N with a limit proof; approval, without one; cumulative voting with a column bound of 3; a `registered` and an `open` write-in; a ranked part | an unknown handle (`ballot.handle`); a replaced credential (`ballot.credential`); a forged tracker signature (`ballot.signature`); another style's contests (`ballot.style`); an altered part (`ballot.part`); a wrong column count (`ballot.column-count`); a limit proof where none is allowed (`ballot.shape`); a column encrypting 2 under a bound of 1 (`proof.selection`); a sum over L (`proof.limit`) |
| 7 log | tiles and a checkpoint with the log's line, the witnesses' lines and an ML-DSA-44 line of an undeclared key, which is ignored; a receipt with an inclusion proof; a `received`; a resubmission answered with the first receipt | an altered tile (`log.root`); a broken inclusion proof (`log.inclusion`); a broken consistency proof (`log.consistency`); a bad line of the log, two lines with one key name and key ID, and a failing line of a declared witness beside a quorum of valid ones (each `log.signature`); cosignatures below the quorum (`log.cosignature`); a ballot before the `lock` row (`lock.order`); a `lock` row signed by the issuer alone (`lock.signature`); a `lock` row naming another code (`lock.code`); a `check-report` not signed by the intake (`row.signature`) |
| 8 lifecycle | two closes, each with a `shake256-48` fingerprint; decisions under `auto` and under `reviewed`; a rejected later ballot that restores an earlier one; `last-counts`, `reissue` and `none` each resolving the counted set | no close of voting (`close.order`); a close with a wrong root (`close.root`); a close below its quorum (`close.quorum`); a second, different close held by the verifier (`close.conflict`); a close whose fingerprint is of another record (`log.fingerprint`); a decision by an undeclared key (`decision.signature`); a decision naming another handle's tracker (`decision.target`); revision 3 after revision 1 (`ballot.revision`); a second ballot under `none` (`ballot.replacement`) |
| 9 guardians | a 3-of-5 ceremony; a share wrapped under `hpke-mlkem1024-p384` with fixed randomness, and vector A.6 of draft-ietf-hpke-pq-05; readiness rows; a zero report | a commit row signed with another guardian's key (`ceremony.signature`); a missing final row (`ceremony.incomplete`); a knowledge proof with one response too few (`proof.guardian`); a readiness factor that is not the guardian's (`proof.ready`); a zero report that covers a ballot (`report.zero`) |
| 10 tally | a sum-path count in two groups; an open-path count with two units, one of them merged, and its cross-check; each export | a missing count row (`tally.rows`); a cell in two groups (`tally.group`); k − 1 guardians (`tally.quorum`); a bad share proof (`proof.share`); a total off by one (`tally.combine`); a total above what its ballots can hold (`tally.range`); a unit with a wrong contest list (`tally.unit`); a first stage over other ballots (`tally.input`); one guardian mixing two stages (`tally.mixers`); a bad shuffle, and a stage that exchanges the marks of two ballots in one contest and keeps every total, which the cross-check alone would pass (each `proof.shuffle`); an opened mark that differs (`tally.opened`); a wrong audit id (`tally.audit-id`); an open count that differs from the opened ballots (`tally.totals`); a cross-check mismatch (`tally.cross-check`); an export row below its quorum (`export.signature`); an altered export file (`export.mismatch`) |
| 11 cast-as-intended | a draft-check recomputation that matches; an inclusion check; a `check-report`; a `refusal` | for the intake: a submission before the lock (`intake.not-open`), and one after the close of voting (`intake.closed`); a request for a post-cast seed check, which no method serves |
| 12 verification | a full record passing steps 1 to 15 | one record per refusal code |

The planned positive full-record vector is the Kanawha County design case
([MASTER_PLAN.md](../../MASTER_PLAN.md)): a US House contest with one selection
and a write-in, at county scale, synthetic throughout.
