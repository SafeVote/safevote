# 12. Refusal codes and verification steps

Verifiers implementing this specification follow the same numbered steps
and report the same refusal codes. The running [Format 2 profile](README.md)
uses Lean for verification in the native executable and browser workers.
Each command checks a bounded kind of evidence. Its success covers the
checks documented for that command. The complete sequence below remains
the draft conformance target.

## 12.1 Refusal-code registry

Codes are tokens `area.reason`. A verifier that refuses reports exactly one
code — the first applicable under its verification procedure — and the row or field
at fault. The intake refuses a submission with the same codes
([§11.5](11-cast-as-intended.md)), and with the two codes of its own at the end
of the table.

| code | raised when |
| --- | --- |
| `encoding.truncated` | input ends before the next required byte of a CBOR item |
| `encoding.reserved` | additional information is 28, 29 or 30 on a permitted major type |
| `encoding.depth` | another array would exceed the reader's nesting budget |
| `encoding.size` | one encoded item exceeds the reader's byte budget |
| `encoding.major-type` | a value uses a CBOR major type outside {0, 2, 3, 4} |
| `encoding.not-shortest` | an item is not in preferred (shortest) serialization |
| `encoding.indefinite` | an indefinite-length item appears |
| `encoding.trailing` | bytes follow the end of a single encoded entry or body |
| `encoding.bad-utf8` | a text string is not well-formed UTF-8 |
| `encoding.control-char` | a disallowed control character appears in text |
| `encoding.token` | a token is empty, too long, or has a disallowed byte |
| `encoding.shape` | an entry or body does not have the shape of its type in the schema: a wrong number of elements, a wrong type, an unknown enumeration value |
| `row.unknown-critical` | an unrecognised critical row type or version |
| `row.oversize` | a log entry exceeds 65,535 bytes, or a body exceeds the limit of its type ([§2.6](02-encoding.md)) |
| `row.missing` | a body the step needs is not available |
| `row.body-digest` | a body does not hash to the digest that names it |
| `row.id` | an entry's `id` is not the id of its body |
| `row.public` | an entry's `public` fields differ from its body |
| `row.duplicate` | two entries have the same id |
| `row.signature` | a signed row of a type without a signature code of its own is not signed by the key its type requires ([§2.5](02-encoding.md)) |
| `suite.unknown` | the definition names an unknown suite id |
| `suite.params` | the suite object differs from the registry entry of its id |
| `suite.element` | a value is not a group element, or a scalar is not below the order |
| `definition.invalid` | a validity rule of [§4.6](04-definition-policy.md) other than rule 9 fails |
| `definition.registry` | the definition names a ciphertext type, shuffle type, signature type or credential type that is not registered or is only reserved, or a key that is not of the class or the form its type requires, or uses a write-in mode its suite cannot yet embed (rule 9) |
| `definition.history` | an earlier version of the definition that is served does not carry the number before its successor's ([§4.8](04-definition-policy.md)) |
| `definition.preset` | a policy field that its preset does not leave open differs from the preset, or the preset is malformed ([§4.11](04-definition-policy.md)) |
| `limits.exceeded` | a declared limit exceeds this verifier's configured bound, or the record exceeds a declared limit |
| `class.unsupported` | the record requires a conformance class (§12.3) this verifier does not implement |
| `roll.order` | a unit's handles are not strictly ascending, a handle appears twice, or the roll is empty |
| `roll.root` | the leaves do not hash to the head's root, or their number is not its size |
| `roll.range` | the head's ranges do not match the units of the definition or of the leaves |
| `credential.type` | a credential's type is not in `policy.credentialTypes`, or its key is an authority's |
| `ceremony.signature` | a ceremony row is not signed by the declared key of its guardian |
| `ceremony.incomplete` | ceremony rows are missing, repeated or out of order; a final row names another record, share key or joint key; or the joint key is the identity |
| `proof.guardian` | a guardian knowledge proof fails |
| `proof.ready` | a readiness proof fails |
| `lock.order` | the log has no `lock` row or more than one, or a row that must follow it precedes it |
| `lock.signature` | the `lock` row is not signed by the issuer and the reviewer |
| `lock.code` | the recomputed election code differs from the `lock` row's, or from the code the verifier was given |
| `log.root` | the tiles do not hash to the checkpoint's root |
| `log.inclusion` | an inclusion proof does not reach the checkpoint's root |
| `log.consistency` | a consistency proof between two checkpoints fails |
| `log.signature` | a checkpoint lacks a valid line of the log, holds two lines with one key name and key ID, or holds a failing line of a declared key ([§7.4](07-log.md)) |
| `log.cosignature` | a checkpoint lacks valid cosignatures of the witness quorum |
| `log.fingerprint` | a fingerprint of a close or a count row that the verifier can recompute differs from the stated value ([§8.1](08-lifecycle.md)) |
| `report.zero` | a zero report covers a ballot, or names a root that is not the log's at its size |
| `close.order` | a close is missing or repeated, the canvass close precedes the voting close, or an entry of a type not allowed after a close follows it |
| `close.root` | a close is not the entry at index `size`, or its root is not that of the first `size` entries |
| `close.quorum` | a close lacks its quorum of valid signatures |
| `close.conflict` | the verifier holds a validly signed close of the same kind that differs from the record's |
| `amend.signature` | a `roll-amend` or a `definition-amend` is not signed by the issuer and the reviewer |
| `amend.credential` | a `roll-amend` names an unknown handle, an old credential that is not the current one, or a new credential that is missing or not allowed |
| `amend.effect` | a `roll-amend` has the effect `void-earlier` under `replacement: none` |
| `amend.chain` | a `definition-amend` does not carry the next number, does not name the version in force as `previous`, or names a new version whose `version` field disagrees ([§4.9](04-definition-policy.md)) |
| `amend.field` | a `definition-amend` changes a field that may not change after the lock ([§4.10](04-definition-policy.md)) |
| `amend.contests` | the `effects` of a `definition-amend` do not list exactly the changed and dropped contests, or give `count` to a contest that was dropped or whose tally shape changed |
| `decision.signature` | a decision is not signed by a canvass key |
| `decision.target` | a decision names an unknown handle, a tracker that is not a ballot of the handle, or a status its target does not take |
| `ballot.handle` | a ballot's handle is not on the roll |
| `ballot.state` | a ballot's `state` is not the number of `definition-amend` entries before it |
| `ballot.credential` | a ballot's `credentialId` is not the current credential of its handle |
| `credential.webauthn` | a `webauthn-*` assertion fails to verify |
| `ballot.signature` | the signature of the voter's credential on a ballot header fails |
| `ballot.style` | `styleId` is not the style of the handle's roll leaf, or the ballot's contests are not those of the style |
| `ballot.part` | a part does not hash to the header's `partDigest`, or names another contest |
| `ballot.column-count` | a part's column count differs from the style's |
| `ballot.shape` | a ciphertext does not have the parts of its contest's type (for `dl`: two parts, the first not the identity); a selection proof is missing or has the wrong number of branches; a limit proof or a write-in field is present or absent against the rules |
| `proof.selection` | a selection proof fails |
| `proof.limit` | a limit proof fails |
| `ballot.revision` | a handle's revisions are not 1, 2, 3, … in log order |
| `ballot.replacement` | the log holds a ballot that `policy.replacement` did not allow the intake to admit |
| `tally.rows` | a contest lacks a `count-row` it needs, or has one it must not have |
| `tally.group` | the tally groups do not cover each cell of the contest once, a `ballots` count is wrong, or a group is below the minimum size |
| `tally.quorum` | a tally group or a unit is not opened by exactly k distinct guardians, or a factor is missing |
| `proof.share` | a partial-decryption proof fails |
| `tally.combine` | a stated total does not satisfy the combination equation |
| `tally.range` | a total is above what its ballots can hold |
| `tally.unit` | a tally row names a mix unit the counted set does not give |
| `tally.input` | the first stage of a unit does not name the unit's ballots, or a later stage does not name the stage before it |
| `tally.mixers` | a unit has fewer than k stages, or one guardian mixed two of them |
| `proof.shuffle` | a proof of shuffle fails |
| `tally.opened` | an opened ballot's marks or text do not match the decryption |
| `tally.audit-id` | an opened ballot's `auditId` is not the digest of its row |
| `tally.totals` | an open-path count does not match the opened ballots |
| `tally.cross-check` | the opened ballots do not match the homomorphic totals |
| `export.signature` | an `export-row` is not signed by the canvass quorum |
| `export.mismatch` | an export file differs from the one the record gives |
| `intake.not-open` | (intake only) the election has not been locked or is not yet open |
| `intake.closed` | (intake only) the submission arrived after the close it had to precede |

### Reasons on decisions

The `reason` of a `decision` ([§8.2](08-lifecycle.md)) is one of the public
tokens below; the detail stays in the private eligibility file. They are not
refusal codes.

| reason | meaning |
| --- | --- |
| `reason.eligible` | eligibility confirmed |
| `reason.ineligible` | the voter was not eligible |
| `reason.affidavit` | the oath or its evidence was missing or deficient (on a `cured` decision: that defect was cured) |
| `reason.credential` | the ballot was cast with a credential reported lost or stolen |
| `reason.late` | received after a deadline that applies to it |
| `reason.duplicate` | the voter has another return in the same channel |
| `reason.other-channel` | a return in a channel of higher precedence counts ([§8.4](08-lifecycle.md)) |
| `reason.superseded` | replaced under the office's reissue procedure |
| `reason.withdrawn` | withdrawn by the voter where the law allows |

### Order within one log entry

1. Check the length of the entry payload. Above 65,535 bytes report
   `row.oversize`. Within that bound, check the reader's byte budget
   (`encoding.size`). The definition's election-wide limits are checked
   separately at step 3 (`limits.exceeded`).
2. Read exactly one canonical CBOR item. Traverse arrays in wire order.
   For each head check that a byte is present, the major type is allowed,
   the additional information is permitted, the argument is complete and
   its encoding is shortest, in that order. Check depth on opening an array.
   For strings check the full length before UTF-8 validity. Refuse trailing
   bytes before interpreting the schema.
3. Read the six fields from left to right. Missing, extra, wrongly typed
   or out-of-range fields give `encoding.shape`. A text token that violates
   §2.3 gives `encoding.token` as soon as that field is reached. Preserve
   the values of the public array for the row-specific checks in §2.4.
   Decoding a token and version alone grants no permission to skip an entry.

### Public-tag ballot header binding

For an entry being checked as a public-tag ballot header at a supported
version, require the critical flag to equal 1 (`encoding.shape`). Refuse an
unsupported critical type or version with `row.unknown-critical`. Apply the
1 MiB body limit before checking the body digest (`row.body-digest`).
Decode the body against the seven-field schema, checking arity before
fields at each fixed array. Validate the [tracker](03-context-hashing.md#34-the-tracker)
under the supplied election code (`row.id`), then the four public fields in
order (`row.public`). The record verifier still has to establish that election
code from the record and perform the credential and ballot checks in §12.2.

### Public-tag ballot parts

Compare the style identifier and the entire ordered sequence of contest identifiers with the effective style (`ballot.style`). Require one body per reference. Apply the 16 MiB bound before hashing each `dl` part. Check its digest and the embedded contest identifier against the reference (`ballot.part`). Check the column count (`ballot.column-count`) and the dimensions of the remaining fields (`ballot.shape`). The [structural reader](../assurance.md#binding-the-contest-parts) stops here. The [integer suite checker](../assurance.md#integer-contest-proofs) implements the element, scalar and proof checks of [chapter 6](06-ballot.md) for parts without text. The [hybrid ballot checker](../assurance.md#signed-hybrid-ballots) verifies the credential body and signature under a supplied snapshot. The [roll verifier](../assurance.md#locked-roll-and-credential-succession) checks membership and replays supplied replacements. A [witnessed prefix](../assurance.md#witnessed-credential-replacements) supplies signed changes at one checkpoint. The [locked log](../assurance.md#signed-lock-and-recording) checks the signed lock and an individual entry under a later checkpoint. The [integrated reader](../assurance.md#signed-ceremony-replay) derives the keys from signed ceremony rows under a pinned definition for one integer profile. The [closed audit](../assurance.md#authenticated-counted-set) checks signed eligibility decisions and both closes for one bounded integer profile. The [pre-close rules audit](definition-wire.md) checks signed definition amendments and one first recording under the resulting rules. The [amended canvass](amended-canvass-wire.md) replays all admissions through both closes. The [amended recount](amended-tally-wire.md) checks signed sum rows under the final definition. The [platform profile](webauthn-ballot-preview.md) verifies assertions under an explicitly authorized test policy. Eligibility evidence outside the roll remains a separate check.

## 12.2 Verification steps and the claim each establishes

Full conformance requires running the numbered steps in order and stopping at the first refusal. The full report lists each step, its claim, its counts and its result, and prints the election's rule list ([§4.13](04-definition-policy.md)). For the running sum-tally profiles, the section order below determines which refusal appears first.

| step | codes |
| --- | --- |
| 1 Decode | `encoding.*`, `row.unknown-critical`, `row.oversize`, `row.missing`, `row.body-digest`, `row.id`, `row.public`, `row.duplicate` |
| 2 Suite | `suite.unknown`, `suite.params` |
| 3 Definition | `definition.invalid`, `definition.registry`, `definition.history`, `definition.preset`, `limits.exceeded`, `class.unsupported` |
| 4 Roll | `roll.order`, `roll.root`, `roll.range`, `credential.type` |
| 5 Ceremony | `ceremony.signature`, `ceremony.incomplete`, `proof.guardian` |
| 6 Lock | `lock.order`, `lock.signature`, `lock.code` |
| 7 Log | `log.root`, `log.inclusion`, `log.consistency`, `log.signature`, `log.cosignature`, `row.signature`, `proof.ready`, `report.zero` |
| 8 Closes | `close.order`, `close.root`, `close.quorum`, `close.conflict`, `log.fingerprint` |
| 9 Amendments and decisions | `amend.signature`, `amend.credential`, `amend.effect`, `amend.chain`, `amend.field`, `amend.contests`, `definition.invalid`, `definition.registry`, `definition.preset`, `decision.signature`, `decision.target` |
| 10 Ballots | `ballot.handle`, `ballot.state`, `ballot.credential`, `credential.webauthn`, `ballot.signature`, `ballot.style`, `ballot.part`, `ballot.column-count`, `ballot.shape`, `proof.selection`, `proof.limit` |
| 11 Counted set | `ballot.revision`, `ballot.replacement` |
| 12 Sum tally | `tally.rows`, `tally.group`, `tally.quorum`, `proof.share`, `tally.combine`, `tally.range` |
| 13 Open tally | `tally.rows`, `tally.unit`, `tally.input`, `tally.mixers`, `proof.shuffle`, `tally.quorum`, `proof.share`, `tally.opened`, `tally.audit-id`, `tally.totals` |
| 14 Cross-check | `tally.cross-check` |
| 15 Exports | `export.signature`, `export.mismatch` |

`suite.element` is raised in whichever step reads the value, and
`log.fingerprint` for a count row in the step that reads the row.

### First refusal across complete sum-tally sections

For `verify-tally` (SVT1) and `verify-amended-tally` (SVX1), finish each of these sections before starting the next. A refusal code in the registry can arise in any section that checks the corresponding evidence.

1. **Arguments and envelope.** Check the mode and pin widths, then parse the bounded packet through EOF, including counts, frame lengths and attachment positions. A truncated final frame or a trailing byte (`invalid-wire`) takes precedence over a duplicate in the enclosed log. Apply other resource bounds when their inputs become available.
2. **Admissions and closes.** In SVT1, check the pinned definition, then scan the admission prefix in log order using the [decode, duplicate and attachment rules](tally-wire.md#structural-refusal-order-for-the-admission-prefix). Verify the roll, signed ceremony, lock (including the supplied election code) and canvass checkpoint, then replay account changes and ballots. Check the decision and close schedule, both signed closes and their fingerprints. SVX1 first verifies its nested [amended canvass](amended-canvass-wire.md): its admission reader checks the pinned definition history and witnessed prefix root before scanning those entries, and replays admissions under the effective definitions. A missing close body takes precedence over a signed wrong total in either profile.
3. **Final checkpoint and entry structure.** Verify the final note under the locked authorities and match its size and root to the exact prefix and count entries. On a match, scan the combined entries in log order, carrying duplicate IDs across the canvass boundary. A count entry encoded as the nonminimal integer zero (`18 00` in hex) gives `encoding.not-shortest`. If the prefix already repeats an ID, return `row.duplicate` first. If the prefix contains that malformed encoding and a count entry repeats a prefix ID, return `encoding.not-shortest` first. With a valid prefix and a stale final root, return `log.root` before decoding the malformed count entry.
4. **Count semantics.** Require the number of count rows to match the declared contests. In supplied row order, check each signed body and its fingerprints, then its group inputs, proofs and totals. Finally check that each declared contest occurs exactly once. Only a complete successful pass returns totals.

The [SVT1 regressions](../../tests/tally-section-priority.ts) sign checkpoints over each edited entry sequence. The [SVX1 regression](../../tests/test_amended_tally.ts) keeps both checkpoints valid while varying the close attachment and the signed count.

### Claims of the full verification procedure

1. **Decode.** Every body decodes under the four-type deterministic subset and
   has the shape of its type; every entry's id, public fields and body digest
   match its body, and no id occurs twice — the bytes are a well-formed `sv2`
   record, and each row is what its entry says. The [SVT1 prefix rule](tally-wire.md#structural-refusal-order-for-the-admission-prefix) orders simultaneous structural faults by entry position and breaks ties within an entry.
2. **Suite.** The suite id is known and its parameters are those of the
   registry — the group and widths every later step uses are fixed.
3. **Definition.** The definition is valid ([§4.6](04-definition-policy.md))
   and within this verifier's limits; where it names a preset, its policy
   follows the preset; where earlier versions are served, they chain to it
   ([§4.8](04-definition-policy.md), [§4.11](04-definition-policy.md)) —
   contests, options, styles, authorities and policy are internally
   consistent.
4. **Roll.** The leaves hash to the head's root, the ranges match, handles
   ascend and every credential is of an allowed type
   ([§5.1](05-roll-credentials.md)) — the voter list and its per-unit counts
   are exactly what the head states.
5. **Ceremony.** The ceremony rows are complete, signed and proven, and give K
   and every share key ([§9.2](09-guardians.md)) — the decryption key is
   shared k of n among the declared guardians.
6. **Lock.** `H_S`, `H_D`, `H_R` and `H_K` recompute from the suite, the
   definition, the roll head and the ceremony; `H_K` is the election code of
   the one `lock` row, which the issuer and the reviewer signed, and of the
   code the verifier was given ([§7.1](07-log.md)) — this is the election
   named by the election code the voter holds.
7. **Log.** The entries hash to the root of the latest checkpoint, which
   carries the log's signature and the witness quorum's cosignatures, and
   consistency holds from every earlier checkpoint the verifier holds; each
   remaining signed row is signed by the key its type requires, and readiness
   proofs and zero reports, where present, hold
   ([§9.5](09-guardians.md)) — the record is the one the witnesses fixed, at an
   agreed content, with independent time evidence.
8. **Closes.** There is one close of voting and, after it, one close of
   canvass; each is the entry at its `size`, states the root of the entries
   before it and carries its quorum, and each fingerprint the verifier can
   recompute matches ([§8.1](08-lifecycle.md)) — the voting set and the canvass
   set are fixed.
9. **Amendments and decisions.** Every roll amendment is signed by the issuer
   and the reviewer and replaces the credential that was current; every
   definition amendment is signed by both, carries the next number, names a
   valid new version that leaves the fixed fields alone, and states its
   effects ([§4.9](04-definition-policy.md)); every decision is signed by a
   canvass key and names a real target — credential replacements, changes of
   the definition and eligibility outcomes are authorised, and the version of
   the definition at every position of the log is known.
10. **Ballots.** For each ballot entry: the handle is on the roll, the state
    is the one in force, the credential is its current one, its signature
    on the header verifies, the style and the parts match the version of
    the definition at that state, and every selection and limit proof holds
    ([chapter 6](06-ballot.md)) — each ballot is a well-formed encrypted ballot
    of a listed voter, encrypting marks within the contest's rules, and is
    bound to that voter, that version and that revision.
11. **Counted set.** Each handle's revisions run in order, the intake admitted
    only what `policy.replacement` allows, and the counted set is derived
    ([§8.3](08-lifecycle.md)) — the ballots that count are exactly those the
    rules allow.
12. **Sum tally.** For each contest, the tally groups cover its ballots, the
    share proofs hold, and every total satisfies the combination equation and
    its range ([§10.1](10-tally.md)) — each total is the sum of the values the
    group's ballots encrypt in that column.
13. **Open tally.** For each mix unit, the stages start from the unit's
    ballots, each proof of shuffle verifies, k guardians open the last stage
    with valid share proofs, and the opened ballots and the count match the
    decryption ([§10.2](10-tally.md)) — the opened ballots are the counted
    ballots, permuted and decrypted, as far as the declared type of the proof
    of shuffle holds ([§13.5](13-trust.md#135-what-a-proof-of-shuffle-rests-on)).
14. **Cross-check.** For each open-path contest, the opened marks sum to the
    homomorphic totals ([§10.3](10-tally.md)) — no option's total differs
    from the sum-path total, which rests on the hash alone. The check does
    not show that marks stayed on their own ballots.
15. **Exports.** Each export is announced by a row of the canvass quorum and
    equals the file the record gives ([§10.4](10-tally.md)) — what officials
    publish is what the record proves.

### Repeated challenges in the finite digest experiment

Fix one authenticated election joint key before sampling any answers. The model gives every participant, including the prover, access to the same table. Each new input receives an independent uniform 32-byte digest. A repeated input gets its first answer, including a query the prover made before submitting a proof. The guardian and selection tags distinguish the two types of input. Within a type, the encoded bytes fix the false statement’s target residue. This lets the count include every first query by every party, even speculative ones. [Wire binding](../../SafeVote/Format2/ReviewedOracle.lean) and [ideal experiment](../../SafeVote/Format2/OracleExperiment.lean)

For `n` first queries, the probability of a forced target hit or two distinct inputs receiving the same full digest is at most `(2n + n(n−1)/2) / 2²⁵⁶`. Up to two 32-byte digests reduce to a particular residue. The collision term counts pairs of first queries. Re-reading a cached answer costs no additional query. Lean proves the fraction for an adaptive query schedule in the finite uniform model. [Finite counts](../../SafeVote/Format2/ChallengeCount.lean)

The receipt proofs identify what a wrong total would require. For an ordinary counted receipt, they locate the reviewed bit in the signed sum group. After amendments they check whether the contest survives and, if it does, retain the option ID from the review at the signed canonical column. An unexpected result yields a forced guardian or selection challenge, or a pair of distinct inputs sharing a hash in the checked attachments, election key, amendment history or definition. Each challenge names the signed contribution or guardian share from which its input was reconstructed. The sum-column result covers every reported integer-suite binary column in either reader mode. The end-to-end receipt theorem starts at the checked test-mode reader. The bound covers the guardian factors and individual binary selection proofs used in these results. [Ordinary and amended receipt theorems](../../SafeVote/Format2/ReceiptExperiment.lean)

Using the bound for a deployed hash requires the random-oracle modeling assumption. Fiat–Shamir analyzes a public hash as an unpredictable challenge to a commitment already fixed by the prover. The protocol uses SHA-256. Its deterministic outputs do not come with that probability guarantee. The Lean transfer theorem therefore requires agreement with the sampled table on every hash input used by the particular receipt proof, including both inputs of each possible collision. The fraction above is an ideal-model probability. Conditioning on agreement with actual SHA-256 outputs would change the sample space. [Transfer theorem](../../SafeVote/Format2/OracleExperiment.lean), [Bellare and Rogaway](https://www.cs.ucdavis.edu/~rogaway/papers/ro-abstract.html), [RFC 8235 §2.3](https://www.rfc-editor.org/rfc/rfc8235.html#section-2.3)

## 12.3 Conformance classes

A class is a scope, not a subset of steps: every class runs all fifteen steps
on the records in its scope.

- **Core.** Contests with `variation` in {plurality, n-of-m} and a
  column bound of 1, measures and retention contests; write-in modes
  `registered` and `open`; the sum path, and the open path with its
  cross-check; `voter-hybrid` and `voter-hybrid-prf` credentials; the suite
  `sv2-int4096-sha256`. Step 13 requires deriving the counted inputs, checking the
  [shuffle](shuffle-transcript.md), opening every row and reconciling totals.
  Step 15 uses the [five integer preview export profiles](file-exports.md).
- **Curve suite.** Adds the suite `sv2-p384-sha512`: arithmetic on P-384 and
  SHA-512 as the suite hash.
- **Ranked.** Adds ranked contests: their range proofs in step 10 and their
  counting certificates in step 13.
- **Cumulative.** Adds a column bound above 1 (`optionRange` > 1) and the
  write-in mode `counter`.
- **Platform credential.** Adds `webauthn-*` credentials and the assertion
  check (`credential.webauthn`).
- **Hidden replacement.** Adds the encrypted voter tag and its mix.

A verifier states which classes it implements; the classes a record requires
follow from its definition. A verifier given a record outside its classes
refuses with `class.unsupported`; like `limits.exceeded`, that says nothing
against the record.
