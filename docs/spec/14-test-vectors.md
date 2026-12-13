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

The [signed-row coverage table](signed-row-coverage.md) maps the draft registry to the running record checks and their wrong-key and changed-signature controls.

Run `make signed-ballot-test` for the [roll](../../tests/RollEvidence.lean),
[signed amendment](../../tests/RollAmendment.lean), [ceremony replay](../../tests/Ceremony.lean),
[closes](../../tests/Lifecycle.lean) and [integer tally](../../tests/Tally.lean).
The roll cases cover a personal path and full-roll audit.

### Refusal coverage

Run `make wire-vectors` to replay the [component cases](refusal-vectors.md).
Each group first establishes an accepted input. A refusal passes only when
the Lean checker returns the expected code. The [runner](../../tests/WireMain.lean)
also emits the registry used by the intake. The [report check](../../scripts/check-wire-vectors.py)
compares that list with §12.1 and checks every case against the tracked report.
After changing the cases, build `lake build test-wire-vectors`, run
`python3 -IB scripts/check-wire-vectors.py --write` and review the diff.

All 90 registered codes have a component example. A single code can cover
several scenarios. For example, the time check uses a locked schedule before
opening. Chapter 11 also calls for submission before the lock. The [open tally cases](#two-shuffle-stages)
now cover a short mixer chain and a guardian who signs both stages.

### Suite encodings

For chapter 1, `make wire-vectors` checks the two registered suites,
a changed descriptor, an unknown suite ID and the scalar and subgroup
boundaries. The [curve vectors](../../tests/WireVectors/Encoding.lean)
encode and decode the generator, its opposite and the identity. The first
two use the same x-coordinate with opposite parity tags. The identity
occupies 49 zero bytes. The [curve contest cases](../../tests/CurveParts.lean)
exercise the four invalid point encodings and a scalar equal to the order.

The [suite descriptors](../../tests/Format2Suite.lean),
[hash-to-scalar answers](../../tests/Format2Nonce.lean) and
[integer hash-to-group answers](../../tests/Readiness.lean) run in
`make test`. The P-384 hash-to-group answer depends on the domain tag
in [CURVE-05](../open-work.md#curve-05).

The signed fixtures replay the same bytes each time. Some are captures from
fresh keys. With `--fixed-vectors`, the [export generator](../../tests/generate-wire-export.ts)
writes two 32-byte public pins and a checked detached results packet to
standard output. [The retained packet](../../tests/fixtures/results-export.bin)
lets the test change just the generation time or the canvass signature.
The [conformance plan](#conformance-plan) still requires fixed-seed
generation, the complete county record, faulted records and the remaining
examples in the table.

### Signed and unsigned rows

Run `node tests/test_chapter_two.ts` after `make build`. The
[retained election](../../tests/fixtures/chapter-two-resigned.bin.gz)
contains two valid signatures over the same count statement.
The [test](../../tests/test_chapter_two.ts) checks that their statement
IDs match, the signature bytes and body digests differ, and each witnessed
root covers the supplied entries in order. The unsigned election definition
has its own body digest. The first guardian commitment binds the definition
hash under the selected suite. For the unsigned credential, the test
hashes the entire credential body and compares the result with the
credential ID in the enrolled roll leaf.

| Signed history | Observed `verify-tally` result |
| --- | --- |
| Each signature in its own history | Accepted in both cases |
| Both signed entries in one history | `row.duplicate` |
| A count body with an extra field | `encoding.shape` |
| A count row carrying a different statement’s ID | `row.id` |

Use `node tests/test_chapter_two.ts --capture build/resigned.bin.gz` with a
new filename to sample another signed election. The [wire runner](../../tests/test_wire_replays.ts)
uses the retained bytes. The [primitive cases](../../tests/cbor/synthetic.ts)
include both optional forms. The [entry limits](../../tests/WireVectors/Encoding.lean),
[row checks](../../tests/WireVectors/Rows.lean) and [open rows](../../tests/OpenRow.lean)
exercise the remaining encoding and attachment checks.

### Hash inputs and derived identifiers

The [Lean replay](../../tests/ChapterThree.lean) compares 24 integer-suite
statements and 24 single-field changes with the [reference encoder](../../tests/chapter-three.ts).
It compares the entire byte string given to SHA-256, the [retained digest](../../tests/fixtures/chapter-three-digests.txt)
and each applicable challenge scalar. The cases cover the context chain,
both share positions, guardian and readiness proofs, selection and limit
proofs, both shuffle challenges, ballot trackers, private commitments,
mix identifiers, readiness and ceremony identifiers. An election with zero amendments
keeps its election code. Run both replays after `make build` or as part of `make test`.

```sh
lake env lean -DwarningAsError=true --run tests/ChapterThree.lean
lake env lean -DwarningAsError=true --run tests/DerivationAnswers.lean
```

The [derived values](../../tests/DerivationAnswers.lean) check the registration
opening against the exact ID and salt, a synthetic private affidavit
commitment, the order of trackers in the first mix input and the order of
ciphertexts in the final audit ID. The public [affidavit check](../../SafeVote/Format2/Affidavit.lean)
authenticates the signed commitment. The election office retains its opening.
The other cases cover [trackers and credential IDs](../../tests/SignedBallot.lean),
[nonces](../../tests/Format2Nonce.lean), [mix units](../../tests/MixUnits.lean),
[the readiness base](../../tests/Readiness.lean) and [ceremony identifiers](../../tests/Ceremony.lean).

### Limited voting

Four candidates stand for three council seats in the West ballot style.
Each voter may choose up to two. At `45759eb9`, the [Lean definition reader](../../tests/RuleRegistry.lean)
accepted the pinned integer definition. Its [§4.13 rules](04-definition-policy.md#413-the-rules-of-an-election)
matched all 371 bytes of the [expected list](../../tests/fixtures/limited-voting-rules.hex).
The contest row records two votes and three seats as separate fields.

After `make build`, run `node tests/test_rule_registry.ts`. The
[case](../../tests/test_rule_registry.ts) builds the unsigned definition
from the public fixture and checks its fixed SHA-256 pin. Its scope ends
at the definition and rule list. The election lock and tally have separate cases.

### Third definition with both predecessors

In [the signed history case](../../tests/test_definition.ts) at `65421456`,
the second definition corrects the measure title. The third changes the
retention values from 30 and 40 to 31 and 41. The ceremony and the signed
lock bind version 3. These changes all precede the lock.

| Draft bodies supplied after the locked definition | Expected and observed result |
| --- | --- |
| None | Locked version 3, oldest available version 3 |
| Version 2 | Locked version 3, oldest available version 2 |
| Versions 2, 1 | Locked version 3, oldest available version 1 |
| Versions 1, 2 or versions 2, 2 | `row.body-digest` |
| Versions 2, 1, 1 | `definition.history` |

Every accepted history preserves the definition pin, election code and
witnessed root. The [rule reader](../../tests/RuleRegistry.lean) produced
the exact [§4.13 list](04-definition-policy.md#413-the-rules-of-an-election)
for all three drafts. The test constructs the 20 expected rows independently.
The first two lists match. The third changes only the retention row.

Run `node tests/test_definition.ts` after `make build` for an election with
fresh keys. The [fixed-seed run](#regenerate-signed-examples) also checks
the digests of the three complete signed packets and their rule lists.

### Replay one verification command

The [command manifest](../../tests/fixtures/wire-replays.json) fixes the argument
list, input length and SHA-256 digests of the input and complete reply for each
case. A refusal also names the expected code. Each case reconstructs the
original request from retained public fixtures.

The [command totals](wire-input-coverage.md#command-results) come from the
manifest. Each case builder describes the exact change to the signed fixture.
Start with the [definition](../../tests/wire-definitions.ts),
[admission](../../tests/wire-admissions.ts), [ballot](../../tests/wire-ballots.ts),
[amended count](../../tests/wire-amended-counts.ts) or [export](../../tests/wire-exports.ts)
for the command you want to reproduce. The [log cases](../../tests/wire-log.ts)
compare two witnessed histories, test a ballot against a checkpoint before its
inclusion and remove a witness signature. The [witness quorum test](../../tests/test_wire_undeclared_witness.ts)
adds a valid ML-DSA-44 cosignature from outside the roster to a full SVT1.
The tally report stays identical. Removing a required cosigner then gives
`log.cosignature` even with the extra signature present.

The [policy cases](../../tests/wire-policy.ts) change the declared rules and
recompute the definition pin so the reader reaches the policy check. The
[encoding cases](../../tests/wire-encoding.ts) include malformed entries
that fail before root or signature verification. The [ceremony cases](../../tests/wire-ceremony.ts)
also exercise the roll, lock and voting close in signed histories. Verifying a saved
intake reply leaves the [timed submission tests](#intake-observations) separate.

After `make build`, run `node tests/test_wire_replays.ts` to compare all
commands with the manifest. To inspect one, run
`node tests/test_wire_replays.ts --emit export-changed-time > build/changed-time.bin`
and pass that file as standard input to `safevote` with the case’s `args`.
Changing the generation time by one second returns `refuse export.mismatch`.
Only regenerate the manifest with `--write` after reviewing the expected
cases and check the resulting diff. Each command covers its own verification
steps. The fifteen-step county record remains a separate case.

### Signed test fixtures

The [seeded generators](#regenerate-signed-examples) reproduce signed test inputs.
The manifest pins the public data for replay. Use a separate output path for a new run. Replaying the retained
files needs only the native verifier and the test dependencies.

| Inputs and regeneration instructions | What the cases isolate |
| --- | --- |
| [Preset, ceremony and enrollment](../../tests/wire-parameters.ts) | The preset pin is independent of the definition pin. The ceremony checks the joint key. The four-slot enrollment command detects a reused key component before it prepares any signing request. |
| [Readiness, zero report and amendment](../../tests/wire-history.ts) | Each signed branch has its own witnessed checkpoint. The changed cases use another guardian’s readiness factor, include a ballot in a zero report or request an unauthorized effect on an earlier ballot. |
| [Ballot submissions](../../tests/wire-proofs.ts) | Two vote-for-one controls pass. Five new signatures bind the changed style, column count, proof shape, individual selection or aggregate limit. The shape case omits a required limit proof. The [approval pair](../../tests/fixtures/wire-approval-proofs.bin) exercises the reverse rule. The ballot without a limit proof passes. Adding a limit proof for the same ciphertexts and signing the changed part gives `ballot.shape`. |
| [Open counts](../../tests/wire-open-faults.ts) | One case changes how many stages belong to the mix. Two more carry signed reports with another row’s audit ID or incorrect marks, each with a matching fingerprint and checkpoint. |

### Remaining component checks

Three [component tests](refusal-vectors.md) have no matching full input.
The decoder budget and suite descriptor cases finish at their respective
readers for the [five profiles](wire-profile-scope.md). The open count
comparison still needs a full input or a proof that the preceding checks
force agreement.

#### Decoder byte budget

[Section 12.1](12-verification.md#121-refusal-code-registry) gives the
row limit priority over the decoder budget. Lean proves
[`Cbor.decode_size_iff`](../../SafeVote/Cbor/Refusal.lean) for every
byte string, depth and budget. The whole-item decoder returns
`encoding.size` exactly when the input is longer than its budget.
Even a malformed array cannot produce that code within budget.

The command supplies the budget. The table records the earlier checks
in the five profiles at `83b482e3`. This routing review is separate from
the proof about the decoder.

| Input | Where the budget is enforced |
| --- | --- |
| Log entries in all four election profiles | The [entry reader](../../SafeVote/Format2/LogEntry.lean) returns `row.oversize` above the same 65,535 bytes passed to the decoder. A tighter [packet frame](../../SafeVote/Format2/PacketReader.lean) can stop earlier. |
| Election setup and rule changes | The [definition](../../SafeVote/Format2/Definition.lean), [previous drafts](../../SafeVote/Format2/DefinitionHistory.lean), [authorities](../../SafeVote/Format2/Authorities.lean) and [preset](../../SafeVote/Format2/PolicyPreset.lean) check 16 MiB first. The [roll](../../SafeVote/Format2/Roll.lean) checks each leaf and head against its own decoding limit. [Range evidence](../../SafeVote/Format2/RollRange.lean) over the head limit returns `limits.exceeded`. |
| Signed bodies and credentials | The [ceremony](../../SafeVote/Format2/CeremonyCommit.lean), [lock](../../SafeVote/Format2/ElectionLock.lean), [amendment](../../SafeVote/Format2/DefinitionAmendment.lean), [credential](../../SafeVote/Format2/Credential.lean), [ballot](../../SafeVote/Format2/BallotHeader.lean), [intake reply](../../SafeVote/Format2/IntakeReply.lean) and [close](../../SafeVote/Format2/Close.lean) readers check the 1 MiB header limit before decoding. The [platform policy](../../SafeVote/Format2/WebAuthnPolicy.lean) maps a failed policy decode to `enrollment.policy`. |
| Contest parts, including the P-384 preview | [Curve verification](../../SafeVote/Format2/CurveParts.lean) uses [the shared part reader](../../SafeVote/Format2/BallotPart.lean). It and the [admission](../../SafeVote/Format2/AdmittedPart.lean) and [sum](../../SafeVote/Format2/SumAggregate.lean) readers check the same 16 MiB before decoding. |
| SVT1, SVX1 and SVU1 counts | The [sum](../../SafeVote/Format2/CountRow.lean) and [open](../../SafeVote/Format2/OpenCountRow.lean) readers check the 64 MiB count limit first. [Mix](../../SafeVote/Format2/MixRow.lean) and [opening](../../SafeVote/Format2/OpenRow.lean) readers check header size and map chunk decode failures to `encoding.shape`. The [opened ballot report](../../SafeVote/Format2/BallotsRow.lean) checks the part limit first. |

The [two SVT1 controls](../../tests/wire-encoding.ts) replace only the
public fields of entry 8 in the signed tally. At 65,535 bytes
`encoding-tally-maximum-entry` reaches `log.root` because the witnessed
root covers the original bytes. At 65,536 bytes
`encoding-tally-oversized-entry` returns `limits.exceeded` in the
[frame reader](../../SafeVote/Format2/PacketReader.lean) before the
entry reaches the decoder.

To replay the [component case](../../tests/WireVectors/Encoding.lean) after
`make build`, pass the same two bytes with two different reader budgets.

```sh
printf '\101\052' | .lake/build/bin/safevote-diagnostics cbor item 2 1
printf '\101\052' | .lake/build/bin/safevote-diagnostics cbor item 2 2
```

The first call returns `refuse encoding.size`. The second returns
`accept 2 h'2a'`. The diagnostic sets a budget directly.

#### Open count disagreement

The [open recount](../../SafeVote/Format2/OpenTally.lean) compares the
opened columns to the grouped sums for the same contest. The SVU1 verifier
and the [CVR and print exports](../../SafeVote/Format2/FileExport.lean)
share that reader. The [exchange election](../../examples/sv2/exchange/open.svu)
passes. The [component test](../../tests/WireVectors/Tally.lean)
changes one computed column and gets `tally.cross-check`.

For the negative case, supply one complete SVU1 whose two accepted counts
disagree, or show that the preceding checks force equality for every
accepted pair. Mutating the signed inputs so far has returned
`proof.shuffle`, `tally.opened` or `tally.totals` earlier. The
[comparison theorem](../../SafeVote/Format2/OpenCrossCheck.lean) characterizes
agreement once both results exist. The [honest opening theorem](../../SafeVote/Format2/OpenSumSound.lean)
assumes honest openings.

At `42d6c12c`, [`recompute_columns`](../../SafeVote/Format2/OpenTotalsColumns.lean)
proves the width and the sum of each column from the supplied marks alone.
[`prefix_accepted_iff`](../../SafeVote/Format2/OpenBeforeCompare.lean)
starts with a sum row located in the authenticated prefix, its declared
contest and a successful recomputation at that contest’s width.
Every signed group already has the required width. Comparison passes
exactly when the opened marks and the signed group totals add to the same
number in each column. With no contributing units and no signed groups,
`count_empty` and `empty_agrees` establish agreement.

[OpenAgreement](../../SafeVote/Format2/OpenAgreement.lean) identifies the
remaining equality for nonempty counts. `count_columns` follows the contest
selection in the actual opened units. The wire bounds keep both totals
below the group order. By `accepted_iff_public_products`, the comparison
passes exactly when raising the generator to each column’s sum of opened
marks gives the product of that column’s ciphertexts after removing the
guardian masks. The proof uses the checked share equations and reads the
ciphertexts and factors directly.

[OpenCellProduct](../../SafeVote/Format2/OpenCellProduct.lean) now gives the
corresponding equation for the final shuffle output. For each successful
mark check, `unmasked_eq` removes the guardian mask from the ciphertext
and recovers the generator raised to the checked mark. `ofMark_eq` takes
the factors in authenticated guardian order. `product_eq` combines these
equations for a list of checked cells, including a nonempty column.

At `5714dfbd`, [`locate`](../../SafeVote/Format2/OpenColumnPosition.lean)
connects the mark read by the recount to its actual final-stage row,
contest offset and guardian factors. This covers complete opening tables
and detached factor files. [`range_at`](../../SafeVote/Format2/OpenRangePosition.lean)
recovers the absolute row offset used to verify each detached range.

At `45733900`, [`column_of_count`](../../SafeVote/Format2/OpenColumnProduct.lean)
constructs the ordered cells for each requested column from a successful
recount. A unit that omits the contest contributes the identity. The proof
pairs lists by position, so identical ballots keep their multiplicity.
`column_product` identifies the product of the unmasked cells with the
group encoding of the recounted total. `accepted_iff_preserved` then gives
the exact test for agreement. Each column product must equal the product
of the unmasked grouped ciphertexts.

At `6d85137c`, [`same_inputs`](../../SafeVote/Format2/OpenInputAgreement.lean)
proves that the two calculations start with the same column product for
any declared open contest. Each counted ballot contributes once when
its style includes the contest. [Omitted contests](../../SafeVote/Format2/OpenAssignment.lean)
and [padding in a merged unit](../../SafeVote/Format2/OpenRowPart.lean)
contribute the identity. The proof allows repeated rows and contests
with encrypted write-in text before the selected column.

For SVU1, `comparison` proves that the two totals agree without
assuming the verifier has already compared them. The proof requires
a common mathematical exponent for the election key, [true shuffle
statements and correct opening masks](../../SafeVote/Format2/OpenUnitsProduct.lean)
for each checked unit, and [correct masks for the signed sum groups](../../SafeVote/Format2/OpenSumProduct.lean).
The exponent appears only in the proof.

**What would close this case?** Retain a complete SVU1 that reaches
`tally.cross-check`, or prove agreement for every pair that passes the
earlier checks. The conditional theorem leaves open whether accepted
transcripts guarantee those shuffle and mask relations. More examples
of honest openings cannot settle that question.

#### Suite parameter boundary

The [chapter 1 test](../../tests/WireVectors/Encoding.lean) changes the
integer descriptor’s order width to 255 bits. The [suite reader](../../SafeVote/Format2/Suite.lean)
returns `suite.params`. This completes the altered-descriptor case for
the [five frozen profiles](wire-profile-scope.md). The following rules
explain why a full command cannot supply that input.

* [Section 1.3](01-notation-suites.md#13-what-a-suite-is) gives the election
  one suite ID. On each integer profile the [definition reader](../../SafeVote/Format2/Definition.lean)
  reads that ID and resolves it against the registry. The
  [command cases](../../tests/fixtures/wire-replays.json) `policy-unknown-suite`
  and `policy-unsupported-curve` return `suite.unknown` and
  `class.unsupported`, respectively.
* [Authenticated drafting](../../SafeVote/Format2/AuthenticatedDraft.lean)
  builds its [snapshot](../../SafeVote/Format2/BallotContext.lean) with
  `SuiteSpec.int4096`. The caller has no descriptor field to change.
* The [P-384 contest preview](../../SafeVote/Format2/CurveParts.lean)
  uses `P384.suite` directly for its columns and proof.

A signed intake reply that quotes the string `suite.params` demonstrates
what the signer reported. Only a verifier returning that refusal itself
can contribute a full input to the [inventory](wire-input-coverage.md).

### Ordinary and open counts

The [ordinary manifest](../../tests/fixtures/wire-tallies.json) freezes 13 complete SVT1 packets reconstructed from [the signed ordinary election](../../tests/fixtures/tally.txt). One accepted election counts two ballots. In the other both voters withdrew. The eleven refusals cover a missing count, an incorrect total, two misplaced decryption proofs, an absent guardian, an unauthorized signer, a stale fingerprint, a repeated contest, reversed guardians and two range violations. [The tally test](../../tests/test_tally.ts) also calculates both accepted roots directly from the log entries.

The [open-count inventory](../../tests/fixtures/wire-open-counts/manifest.json)
contains 19 complete SVU1 cases with their pins, source, packet length,
SHA-256 and report or refusal. Seven accepted records cover the exchange
sample, separate units, a merged unit, both kinds together, a replacement,
a write-in and zero turnout. Twelve refused records cover eight errors.

The [four-voter election](../../tests/fixtures/wire-open-counts/mixed-units.svu)
sets a minimum of two ballots per unit. Two people can vote on both
measures. One other voter has only the city measure and the last voter
has only the library measure. The two short styles merge. The full style
forms a separate unit. Both units contribute to both counts. Lean checked
the opened votes against the independent sums and returned `[2, 1]` for
city and `[1, 2]` for library. The [structure check](../../tests/wire-mixed-units.ts)
recomputes both unit identifiers and checks all twelve signed row projections.
Use `--emit mixed-units` to replay the retained election or run
`node tests/generate-views.ts --mixed-units` to sign a fresh one.

After `make build`, run both replay commands or use `--emit` with one name from the relevant manifest to obtain the original binary input. For example, the following commands write the missing ordinary count and a substituted open ballot.

```sh
node tests/test_wire_tallies.ts
node tests/test_wire_open_counts.ts
node tests/test_wire_tallies.ts --emit missing-count > missing-count.svt1
node tests/test_wire_open_counts.ts --emit substituted-ballot > substituted-ballot.svu
```

### Two shuffle stages

The [retained pair](../../tests/fixtures/open-repeat-mixer.br) holds the
ballots and ciphertexts fixed. In `open-fault-distinct-mixers` two
guardians each sign one stage. Two ballots count, with one vote for each
city option. In `open-fault-repeat-mixer` the first guardian also proves
and signs stage two. The [generator](../../tests/mix-row-vectors.ts)
binds its proof to that guardian and stage. The guardian openings, count
fingerprints and final checkpoint follow the changed chain.
`verify-open-tally` returns `tally.mixers`. The separate short-chain
case returns the same code.

Use the [command replay](#replay-one-verification-command) for either case.
To sample a fresh signed pair, run
`node tests/generate-views.ts --open-unit-repeat-mixer > build/repeat-mixer.br`.

### Intake observations

Run [the timed intake test](../../tests/test_wire_intake.ts) with `node tests/test_wire_intake.ts`. The [observations](../../tests/fixtures/wire-intake/observed.json) pin one synthetic signed submission and the exact HTTP responses at revision `24f8b832`. Each trial starts from the same authenticated seven-entry lock in a new SQLite store. Voting opens at second 100 and closes at 200.

| Observation | Expected and observed response | Resulting log |
| --- | --- | --- |
| 99, 200 and 201 | HTTP 409 `outside-window` | Original seven entries |
| 100 | HTTP 200 with a witnessed history | Eight entries, verified by Lean |
| 201 with intake frozen | HTTP 409 `recording-frozen` | Original seven entries |

The HTTP refusals are unsigned and leave the signer idle. This service
requires a verified lock to start and gives the same window error on
both sides. To capture another synthetic trial without replacing these
fixtures, supply `--capture` followed by a new directory name.

The [local protocol replay](../../tests/test_timed_protocol.ts) covers the
two [chapter 11](11-cast-as-intended.md#115-dispute-evidence) cases. It
uses three distinct eligible voters and a synthetic clock. The fixture
generator prepares the signed histories in advance. Each submission goes
through the Lean verifier against the observed history. The test signer
then signs the refusal returned for the submitted ballot. The
[manifest](../../tests/fixtures/wire-intake-protocol/observed.json)
pins the ten inputs and all three observations.

| Arrival | Witnessed state | Observed result |
| --- | --- | --- |
| 98 | Six ceremony entries. The lock comes next. | Signed `intake.not-open`. History stays at six entries. |
| 150 | The seventh entry locks voting for seconds 100 through 199. | Accepted. The eighth entry is the submitted ballot, with its exact attachments. |
| 202 | The ninth and tenth entries close voting and canvass. | Signed `intake.closed`. History stays at ten entries. |

Run `node tests/test_timed_protocol.ts` after `make build`. To generate
a new signed example, append `--capture build/new-intake` with a fresh
directory name. The [progression checks](../../tests/timed-prefixes.ts)
match both signed timestamps at each observed checkpoint and compare the
entries and attachments across the trial. The replay checks both signed
refusals with `verify-intake-reply` under the later authenticated lock.
Swapping subjects gives `row.id`. Moving the clock to 150 leaves both
log-based refusals unchanged. With the locked history held fixed, only
100 and 199 pass out of 99, 100, 199 and 200.

#### Check one intake observation

Run `safevote check-intake-step test PIN CODE checkpoint` for a witnessed
note or replace `checkpoint` with `canvass` for the closing SVC1. Standard
input is the arrival second (unsigned big-endian 64-bit, at most 2^53 − 1)
followed by three nonempty fields. Each starts with its unsigned big-endian
32-bit byte length.

1. The unamended SVA1 used to validate the fresh candidate, up to 16 MiB.
2. The signed SVB1 submission, up to 16 MiB.
3. A witnessed note up to 1 MiB or the complete SVC1 up to 16 MiB.

The [decision](../../SafeVote/Format2/IntakeDecision.lean) authenticates
the candidate against the base, including its signature and eligibility.
For an observation before the lock, the base must end at the lock and
the earlier note must cover exactly the preceding rows. During voting the
note is the base checkpoint. For the closed case the base must be the
exact log prefix before the signed voting close. The output gives the
subject, arrival, observed size, zero-based boundary positions and timing
refusal. A null refusal allows admission to continue. A malformed request
or invalid evidence fails the command. The log proves prefix order.
The observer supplies the arrival time and the checkpoint current at that
time. A witnessed prefix can be replayed later, so its verdict alone cannot
establish whether voting is still open. An election that never locks cannot
use the later lock to authenticate its pre-lock note.

### Complete district records

Run `make build` and `node tests/test_wire_districts.ts`. The [manifest](../../tests/fixtures/wire-districts.json) pins the two-contest election at `4d6f5845`. It records the definition pin, election code, length and SHA-256 of each complete SVT1 packet and the expected report or refusal. The [runner](../../tests/test_wire_districts.ts) checks the source digest and reconstructs the packets from [retained signed fields](../../tests/fixtures/districts.txt). Each has its own witnessed final checkpoint. `make verify-tally` also checks the roots against the original log entries.

| Packet selector | Expected and observed result |
| --- | --- |
| `city-first` | Two counted ballots. City totals are [0, 1] in Ward and [1, 0] in Annex. Library totals are [1, 0] in Ward. |
| `copied group proof` | `proof.share` |
| `reversed groups` | `tally.group` |
| `stale second fingerprint` | `log.fingerprint` |
| `duplicate city omits library` | `tally.rows` |

To export a complete input, run `node tests/test_wire_districts.ts --emit 'copied group proof' > case.svt1`. Use the manifest's pins with `safevote verify-tally test PINHEX CODEHEX < case.svt1`. This inventory covers five retained district records. The [seeded district test](../../tests/test_seeded_districts.ts) checks both groups and four refusal cases. The [county election](county-record.md) has its own acceptance criteria.

### Held close evidence

The [pair manifest](../../tests/fixtures/held-close.json) fixes the source records, pins, input hashes and expected replies for [the held-close command](tally-wire.md#check-a-separately-held-close) at the `90b10bb5` fixture revision. Run `make build` and `node tests/test_held_close.ts` to replay the pairs. To extract the voting conflict, run the following from the repository root.

```sh
node tests/test_held_close.ts --emit voting-fingerprint > build/voting.pair
.lake/build/bin/safevote verify-held-close test \
  9e600d02790a82063f046bbf98f19b8eb8f77e0d6a26ee04d9ef3a995cae06a3 \
  01c0bfefc9d002bd525c3e90306b52dd29512b57d27946b6056bbf4008de4d1e voting < build/voting.pair
```

Expect `refuse close.conflict`. The [signed voting bodies](../../tests/fixtures/districts.txt) in fields 39 and 66, numbered from zero, both close an eleven-entry prefix with the same root. One includes a fingerprint and one omits it. The earlier [checkpoint control](../../tests/WireVectors/Lifecycle.lean) exercises incompatible checkpoint roots. A full agreement comparison reports `log.voting-conflict` on this pair because it names the earliest disputed stage.

The `canvass-only` pair matches for voting and conflicts for canvass. Refreshed witness signatures and a changed order of later count rows leave both close statements intact. The [test](../../tests/test_held_close.ts) also covers a missing close attachment, a damaged witness, incorrect totals, missing records, bad pins and an unknown phase.

### Timed inclusion

Run `make device-inclusion-test`. The [fixture](../../tests/device-inclusion-fixture.ts) creates a signed acknowledgement and an eight-entry witnessed history. All three supported method lists must admit revision 1 under the opt-in reader. The [checker](../../tests/test_device_service.ts) must confirm the expected root twice across a restart and refuse the third download. The [store test](../../tests/test_device_store.ts) requires exactly one success when two processes compete for one remaining download. See [§11.2](device-inclusion.md) for the packet layout.

### Refusing a seed check after casting

The chapter 11 case uses an election that offers both `draft-check` and
`second-device`. The [service regression](../../tests/test_device_service.ts)
appends 32 synthetic seed bytes to the 36-byte inclusion request for an
admitted tracker and revision. The local service returned HTTP 400 with
an empty body and `Cache-Control: no-store`. The original request then
returned the expected witnessed root twice across a restart. The third
read was refused. The malformed request consumed neither allowed read.

The [voter session regression](../../tests/test_hosted_voter_session.ts)
uses scripted device operations. It challenges an uncast draft, returns to
review or edits the selection, then casts a fresh draft. Invoking the
challenge action again after recording kept the identical session state
and tracker. The event list stayed unchanged in both paths. Run
`make voter-session-test device-inclusion-test` to check both boundaries.

### Witnessed platform ballot

The [public fixture](../../tests/fixtures/webauthn-witnessed.txt) captured at `bfb434e9` contains 14 base64 lines. In order these are the definition pin, election code, original SVA1 history, policy, approved digest, handle, nonce, credential, enrollment assertion, signed amendment, amended history, tracker, accepted history and wrong-tracker history. Reuse these exact bytes to compare hosts. Fresh Chromium recordings use new keys and new election pins.

The signed roll starts with one hybrid voter. Both officials authorize the device change at position 7. The accepted ballot occupies position 8 at revision 1 in a nine-entry checkpoint. The second history has its own witnessed root and a genuine assertion by the same key for another tracker. Its expected refusal is `credential.webauthn`. Changing the witness signature instead produces `log.signature`.

| Path exercised | Accepted history | Wrong tracker |
| --- | --- | --- |
| [Service head and prefix checks](../../tests/test_witnessed_platform.ts) used by the recording service and organizer review | Matching root and size, one replacement | Refused at assertion |
| [Voter receipt selector and Node lookup](../../tests/test_witnessed_platform.ts) | `present` at the verified root | Refused before reporting inclusion |
| [C and Python](../../tests/test_core.py) and [all five public bindings](../../scripts/check-clients.sh) | Exact admission report with one ballot | Same refusal bytes as the CLI |
| [WebAssembly in Chromium and WebKit](../../wasm/test-admissions.ts) | Direct and worker replies match native Lean | Same refusal bytes as the CLI |

After `make build`, run `node tests/test_witnessed_platform.ts` to replay the 14-field admission fixture. Run `scripts/check-clients.sh --witnessed-platform` after `make native` for the public bindings, and `make wasm-test` for the browser suite.

Run `node tests/test_witnessed_platform.ts --final` to replay a second election from admission through the count, offline. Its gzip file contains 15 base64 lines. The first 14 have the field order above and the last holds the signed SVT1 tally. The test pins the definition, election code, admission root and final root independently of the file. [Final fixture](../../tests/fixtures/webauthn-final.txt.gz) · [Replay test](../../tests/test_witnessed_platform.ts)

| Check on the final fixture | Expected result |
| --- | --- |
| Witnessed admission compared with the first nine entries of the final log | Same Merkle root, including the signed ballot at position 8 |
| Signed tally and ballot disposition | Twelve log entries. Revision 1 counts once. City totals are one Yes and zero No. |
| Final receipt lookup | Recorded tracker and revision 1 give `counted`. Revision 2 gives `mismatch`. An absent tracker gives `missing`. |

Each new sample uses a Chromium virtual authenticator and generates new keys and pins. The [sampling instructions](webauthn-ballot-preview.md#witnessed-admission) describe how to retain another public election. The platform ballot in this sample uses a separate client. The [ordinary voter page](wire-page-matrix.md#mixed-credential-assignment) also has its own tests for both the initial hybrid key and a replacement passkey. The [combined poll](wire-page-matrix.md#one-election-from-roster-approval-to-the-count) also starts at roster approval and finishes with the downloaded receipt under the same pins. These fresh browser trials do not supply fixed-seed bytes for the [conformance plan](#conformance-plan).

### File exports

[The five file digests](file-exports.md) fix the results, participation, event, cast vote and print bytes. `make verify-exchange` compares each file to its checked-in vector, checks fresh signatures and witnessed placements, and refuses changed file digests. The [CVR schema check](file-exports.md#check-the-cvr-schema) also rejects a string in place of a numeric vote count.

### Guardian ceremonies

The [guardian ceremony](09-guardians.md) fixes the joint key and each
guardian's verification key before voting starts. The three public transcripts
exercise different thresholds. Each contains one commitment and one final
statement per guardian, plus a signed delivery for every ordered pair of
distinct guardians.

| Replay | Signed rows | Sum of the public test polynomials | Expected keys |
| --- | --- | --- | --- |
| [Two of three](../../tests/CeremonyThree.lean) | 3 commitments, 6 deliveries, 3 finals | `12 + 6x` | Joint `g^12`, share exponents 18, 24, 30 |
| [Three of four](../../tests/CeremonyFour.lean) | 4 commitments, 12 deliveries, 4 finals | `18 + 10x + 26x²` | Joint `g^18`, share exponents 54, 142, 282, 474 |
| [Three of five](../../tests/CeremonyFive.lean) | 5 commitments, 20 deliveries, 5 finals | `25 + 15x + 35x²` | Joint `g^25`, share exponents 75, 195, 385, 645, 975 |

All three replays reject a correctly signed final statement that names another
guardian's share key. The four-guardian replay also rejects a signed commitment
with only two coefficients where three are required. The five-guardian replay
rejects a commitment signed by another guardian and a proof missing one response.

The [tally test](../../tests/GuardianSubsets.lean) uses the same four public
polynomials with a separate encrypted aggregate. Quorums `123`, `124`, `134`
and `234` each recover and verify totals `[2, 1]`. The factors recombine
correctly in all 24 permutations. Both checked tally paths reject the 20
orders with unsorted indices. They also reject repeated or missing guardians
and factors attributed to the wrong guardian. With the five-guardian
polynomials, all ten groups of three recover and verify the same totals.

The [single delivery](../../tests/OpenedShare.lean) and
[recipient batch](../../tests/RecipientShares.lean) tests use a supplied
opener. All three transcripts hash a 1,713-byte mock envelope for each directed pair.
In the four-guardian case, guardian 2 checks deliveries from 1, 3 and 4.
In the five-guardian case, all five recipients check their incoming deliveries
using public test scalars and reproduce their final signing inputs.
The [HPKE transport rehearsal](../../clients/go/guardiantransport/README.md) also uses two separately held keys and real ciphertexts. With Appendix A.6's public test recipient and encapsulation, the draft authors’ Rust sender seals the 32-byte big-endian scalar 5 using the §9.3 context for guardian 1 to guardian 2 in `OpenedShare.lean` and empty AAD. Its ciphertext is `6371a30f65a68e44a196de63ae862b1cdfc16bdde026c86cc6ebce1812fedb5161237225a05ec8ff30a7b025c00988bd`. Go must recover exactly 5 and refuse a changed recipient index. The [upstream vector](https://github.com/hpkewg/hpke-pq/blob/6433c8fce0b8b749dfc86c1095081a88698ccfab/test-vectors.json) retains its own published info, AAD and plaintext. Full registry coverage remains open. The [standalone roll proof
vectors](../../tests/RollEvidence.lean) separately reconstruct a seven-leaf tree
from the middle unit’s three leaves and three border hashes. They also check
the full range, an empty unit, and changed leaves, hash order and proof lengths.

#### Generate fresh public transcripts

Run the [generator](../../tests/generate-ceremony.ts) from the repository
root with the [development Node version](../development.md). To inspect new
examples without replacing the checked-in fixtures, run

```sh
mkdir -p build
node tests/generate-ceremony.ts > build/ceremony-three.txt
node tests/generate-ceremony.ts --four > build/ceremony-four.txt
node tests/generate-ceremony.ts --five > build/ceremony-five.txt
```

The generator creates fresh guardian signing keys in memory. Each run changes
the definition pin and signatures. Each file starts with four base64 lines
for the definition, its pin, `guardianRecord` and `ceremonyHash`. All entries
come next, followed by their bodies in the same order and the signed negative
cases. The [three-guardian file](../../tests/fixtures/ceremony-three.txt) has
30 lines and the [four-guardian file](../../tests/fixtures/ceremony-four.txt)
has 50, including a second signed delivery from guardian 1 to guardian 2.
The [five-guardian file](../../tests/fixtures/ceremony-five.txt) has 70 lines,
including three signed alternatives. To reproduce the retained five-guardian
file, use the [fixed-seed ceremony command](wire-cases/09.md). Run
`make signed-ballot-test` to check the retained files.

### Readiness

[Independent arithmetic vectors](../../tests/Readiness.lean) check the integer base, challenge, responses and factor. The [signed replay](../../tests/ReadinessRow.lean) generates fresh statements from the same keys as a two-of-three ceremony. Guardians 3 and 1 together meet the threshold. A single valid guardian falls short. A repeated guardian, wrong signer, substituted factor or proof made for a different base fails. Run `make signed-ballot-test drivers="Readiness ReadinessRow"`.

### Zero reports

The [signed report tests](../../tests/ZeroReport.lean) generate a fresh two-member canvass and sign roots over existing log prefixes. They cover an empty log, the seven entries before the first ballot, a report published later, and a signed prefix with a ballot in the middle. The last case must fail with `report.zero`. The tests also change the root, size, signer set, public fields and entry position.

## When WIRE-04 is complete

Use the [frozen lists](#conformance-plan) for these three checks. Record the revision
tested and link each expected result to the observed result.

1. **Chapter cases.** Replay every listed positive and single fault, plus a complete
   synthetic county election through verification steps 1–15. Confirm the specified
   acceptance or exact refusal in every case.
2. **Refusal inputs.** For each replayable [registered refusal](12-verification.md#121-refusal-code-registry),
   retain the full input and any separate evidence. For `intake.not-open` and
   `intake.closed`, retain the timed submission and observed protocol refusal.
   If an earlier check prevents a code on a particular route, cite that check and
   the profile rule that excludes the case on that route. A missing fixture or
   required chapter case stays open.
3. **Profiles.** For every [profile](wire-profile-scope.md), list the applicable
   [service operations](wire-service-matrix.md), [organizer and voter actions](wire-page-matrix.md)
   through the displayed result, and [all five client paths](wire-client-matrix.md).
   Check each applicable case and explain each exclusion from the profile.

The [component checks](refusal-vectors.md) cover all 90 codes. The [command cases](#replay-one-verification-command),
[ordinary and open records](#ordinary-and-open-counts), [district records](#complete-district-records),
[held-close pairs](#held-close-evidence), [intake observations](#intake-observations)
and [witnessed platform ballot](#witnessed-platform-ballot) preserve the evidence collected so far.

## Regenerate signed examples

For each [frozen chapter case](#conformance-plan) that requires a signed
example, identify the retained input and the command that generates it.
One example may cover several cases. Regeneration is complete when every
such example reproduces its uncompressed bytes from the recorded seed.
A missing case stays open. Later additions and separate runs with fresh
browser credentials do not extend this list.

Run `make seeded-vectors` from the repository root with a C compiler and
the OpenSSL 3.5 command, headers and library. On macOS the Makefile looks for Homebrew’s
`openssl@3`. For another installation set `OPENSSL_PREFIX` to its prefix.
The normal `make test` replays the retained public inputs without building
this extra signer.

For [chapter 11](wire-cases/11.md), run `make seeded-challenge-test` with
the same signer and the [Wasm toolchain](../../wasm/README.md).
It regenerates the chapter 5 signed audit, reconstructs the discarded
ballot and checks the disclosure in a fresh Lean/Wasm instance. The
[Wasm workflow](../../.github/workflows/wasm.yml) runs this alongside
the retained example. The expected SHA-256 of the tracker and SVQ1
input is `07d9b8bc74b89ac198ad6a5b887440abc571e191333f12d8d8e61331287ae512`.

The [regeneration test](../../tests/test_seeded_vectors.ts) compares all
uncompressed bytes of sixteen retained files. The following table maps
them to the chapter checks. The [generator list](../../tests/sig/fixed-vectors.ts)
pairs each ordinary output with its exact command arguments.

| Chapter | Retained signed examples | What the verifier checks |
| --- | --- | --- |
| [2](wire-cases/02.md) | `chapter-two-resigned.bin.gz` | Each signature verifies alone. Logging the same statement twice gives `row.duplicate`. |
| [4](wire-cases/04.md) | `definition-amend.txt`, `chapter-four-amendments.txt.gz`, `amended-drop-option.txt.gz`, `chapter-four-preset.txt.gz`, `wire-preset-fixed.txt` | Amendment history, three invalid amendments, removal of an option, an adopted preset and a change to a fixed rule |
| [5](wire-cases/05.md) and [9](wire-cases/09.md) | `wire-history.txt.gz` | Replacement policy, guardian readiness and the zero report before voting |
| [6](wire-cases/06.md) | `wire-unknown-handle.txt.gz`, `wire-proofs.bin`, `vote-for-two.txt.gz`, `wire-approval-proofs.bin` | Unknown handle, both vote-for-one choices and five refusals, a vote for two and an extra proof under approval voting |
| [8](wire-cases/08.md) | `closed.txt` | Both signed closes, decisions, fingerprints and the selected ballot |
| [9](wire-cases/09.md) | `ceremony-five.txt` | Three of five guardians, wrong commitment signer, missing final row and short proof |
| [7](wire-cases/07.md) and [11](wire-cases/11.md) | `intake-replies.txt`, `check-report.txt` | Signed receipt, refusal and draft mismatch report |
| [10](wire-cases/10.md) | `results-export.bin` | Detached results export, changed timestamp and damaged canvass signature |

The following tests check complete generated inputs by digest and verify the result with Lean.

- The [third lock test](../../tests/test_definition.ts) compares two runs
  in different directories and checks the digests of the packets and rule lists.
- The [roll and credential test](../../tests/chapter-five.ts) checks a
  generated audit and credential registry, then replays the roll decisions
  in Lean and verifies both signature types on the same amendment.
- The [ordinary tally test](../../tests/test_seeded_tally.ts) checks the
  generated source, two signed counts and eleven exact refusals. The original
  [client comparison](wire-client-matrix.md) retains its historical election.
- The [registered](../../tests/test_registered_tally.ts) and [open write-in](../../tests/test_seeded_write_in.ts) tests check a swapped tally column and a changed name.
- The [district](../../tests/test_seeded_districts.ts) and [mixed-unit](../../tests/test_seeded_mixed_units.ts) tests check grouped sums and the open count across distinct and merged units.
- The [witness test](../../tests/test_wire_undeclared_witness.ts) checks three complete histories. The extra signature uses the public [C2SP witness seed](../../tests/log/c2sp/oracle_test.go). On the regenerated election, [Lean](../../tests/WireVectors/Log.lean) also verifies the receipt and checkpoint extension. The test pins both paths and checks the [exact refusals](wire-cases/07.md) for an altered sibling.
- The [full report test](../../tests/CheckReport.lean) checks all 23 fields, including the wrong signer and context.
- The [second-device test](../../tests/test_device_inclusion.ts) checks inclusion and an altered receipt. The [timed test](../../tests/test_timed_protocol.ts) reproduces both signed refusals and the intervening admission.

The public seed is separated by case, draw number and length. The
[test signer](../../tests/sig/fixture-openssl.c) uses OpenSSL’s
deterministic signature options for the three components. The ballots use
the Lean test sealer. Anyone can reconstruct these signing keys. Running
the ordinary election generators without `--fixed-vectors` produces fresh keys.

At `90b2a824` four new fixtures and the existing signed preset supplied
reproducible inputs for 17 of the 150 command cases. All 107 refusals matched the previous replies
byte for byte. Six accepted replies changed only in their digests. At `b0fe9a91`
the eight additional tests above passed with their pinned inputs.

At `b0949cd2` the seeded suite also passed the following checks.

| Input | Expected and observed outcome |
| --- | --- |
| [Two held closes](../../tests/test_held_close.ts) | All 27 verdicts on 16 pairs matched the original manifest, including separate voting and canvass conflicts. |
| [Open count faults](../../tests/test_seeded_open_faults.ts) | Both controls counted two votes. The short chain and repeated mixer returned `tally.mixers`. Changing an audit ID or a mark returned `tally.audit-id` or `tally.opened` respectively. |
| [Results](../../tests/test_witnessed_results_export.ts), [participation and events](../../tests/test_record_exports.ts), [cast vote records and print](../../tests/test_open_exports.ts) | All five exports reproduced the expected signed inputs. The tests verify file contents and witnessed placement. |
| [Detached county example](../../tests/test_seeded_county.ts) | Two generations matched all 13 file digests. The [report check](../../tests/test_county_files.ts) verified all 15 findings, including 64 votes for Kim, one write-in for A and checkpoint 86. |

At `0491e20c` the following checks also passed on macOS arm64 with Node
24.24.0 and the native Lean verifier. Run them with `make seeded-vectors`.
The deterministic passkey case uses an OpenSSL test key. The separate
[Chromium trial](wire-page-matrix.md#one-election-from-roster-approval-to-the-count)
checks the browser path with a virtual authenticator.

| Chapter | Regenerated evidence | Observed result |
| --- | --- | --- |
| [2](wire-cases/02.md) and [3](wire-cases/03.md) | [Signed row and encoding checks](../../tests/test_seeded_early.ts) | Two valid signatures yielded the same tracker. All three changed rows and 17 tally and intake cases returned their expected verdicts. |
| [5](wire-cases/05.md) | [ES256 replacement and ballot](../../tests/test_seeded_platform.ts) | The new key signed the counted ballot. Its valid assertion for a different tracker gave `credential.webauthn`. |
| [6](wire-cases/06.md) | [Two district styles](../../tests/test_seeded_ballots.ts) and [retired credential](../../tests/chapter-five.ts) | Both original ballots passed. The wrong contest list gave `ballot.style`, a damaged signature gave `ballot.signature`, a changed part gave `ballot.part` and the former key gave `ballot.credential`. |
| [7](wire-cases/07.md) and [11](wire-cases/11.md) | [SQLite receipt retry](../../tests/test_seeded_log.ts) | The first submission requested one witness signature. The same submission after restart returned the original receipt and left the head at eight. |
| [8](wire-cases/08.md) | [Signed replacement decisions](../../tests/test_seeded_lifecycle.ts) and [skipped revision](../../tests/chapter-five.ts) | Rejecting revision 2 restored revision 1. A second ballot under `none` gave `ballot.replacement`. Jumping from 1 to 3 gave `ballot.revision`. |
| [10](wire-cases/10.md) | [Two-contest exchange](../../tests/ChapterTen.lean) | The intact shuffle passed. Swapping one contest between rows preserved all four totals and gave `proof.shuffle`. The altered unit, tracker order, proof, export quorum and file each gave the expected refusal. |

At `df6dce07`, the [witness test](wire-cases/07.md) also checked seven
lock and quorum faults on the same regenerated election. The original
and outsider-signed counts agreed. All eight refusals matched exactly.

**Remaining signed inputs.** The [full county run](county-record.md#complete-county-trial)
requires 48,898 ballots. The 65-ballot regression exercises the same file layout.
The [chapter 12 report](wire-cases/12.md) tracks the county result and
the unresolved count comparison. The [cumulative definition](wire-cases/04.md)
and [mixed shuffle types](wire-cases/04-refusals.md) remain open under
the frozen list. Keep the original client captures for comparisons with
published results.

## Chapter results

The table links the [frozen cases](#conformance-plan) to inputs, expected
answers and replay commands. An accepted contest part establishes the result
for that part. Only a complete signed election can establish the result for
the whole record. Replaying retained signed bytes is reproducible. Generators
that still choose fresh keys need fixed seeds to meet the regeneration rule.

| Chapter | What the tests check |
| --- | --- |
| [1. Suites](wire-cases/01.md) | Both groups, scalar and point encodings, and the pending curve domain tag |
| [2. Encoding](wire-cases/02.md) | Canonical bytes, optional fields, row identities and exact refusals |
| [3. Identifiers](wire-cases/03.md) | The bytes and digests of 24 statements and 24 single-field changes |
| [4. Definitions](wire-cases/04.md) · [Refusals](wire-cases/04-refusals.md) | Exact rule bytes, a removed option, and the blocked case requiring two registered shuffles |
| [5. Credentials](wire-cases/05.md) | Key derivation, signatures over the same amendment and credential succession |
| [6. Ballots](wire-cases/06.md) | Which choices have signed election evidence and which have contest-part checks |
| [7. Log](wire-cases/07.md) | Tiles, checkpoint signatures, inclusion, consistency and receipt retries |
| [8. Lifecycle](wire-cases/08.md) | Voting and canvass closes, decisions, fallback and replacement |
| [9. Guardians](wire-cases/09.md) | Three-of-five ceremony, share transport, readiness and zero reports |
| [10. Tally](wire-cases/10.md) | Sum and open counts, whole-contest exchange, export quorum and file bytes |
| [11. Voter checks](wire-cases/11.md) | Draft comparison, inclusion, signed reports and timed refusals |
| [12. Verification](wire-cases/12.md) | County election, complete refusal inputs and the outstanding nonempty count comparison |

## Conformance plan

The [WIRE-04 baseline](https://github.com/SafeVote/safevote/tree/83b482e3) fixes
the chapter cases below, the [refusal registry](12-verification.md#121-refusal-code-registry)
and the [five profile families](wire-profile-scope.md). Track any later additions
separately. The finish condition includes a complete synthetic county record
through verification steps 1–15.

The [input inventory](wire-input-coverage.md) lists retained verification inputs
by refusal. The five manifests supply complete inputs for 85 of 90 codes.
[Three codes](#remaining-component-checks) have component checks only. Two further codes have
[signed timed observations](#intake-observations). A code with an example can
still have other required single faults. Run `python3 -IB scripts/check-wire-coverage.py`
to compare the inventory against the manifests and registry. The [record replays](#ordinary-and-open-counts) check the actual verifier replies.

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
| 12 verification | a full record passing steps 1 to 15 | one full input per replayable refusal code, including a second signed close for `close.conflict`. Record the timed submission and response for the intake-only codes `intake.not-open` and `intake.closed` |

The planned positive full-record vector is the Kanawha County design case
([MASTER_PLAN.md](../../MASTER_PLAN.md)): a US House contest with one selection
and a write-in, at county scale, synthetic throughout. The
[county record calculation](county-record.md) identifies which reader
limits block this vector and what the full run must include.
