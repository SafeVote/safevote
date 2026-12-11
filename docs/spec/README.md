# SafeVote format 2 (`sv2`) — normative specification

New to SafeVote? [SafeVote in short](../in-short.md) gives the idea in five
steps and maps each part to its chapter here.

**Status — partially implemented draft.** Format 2 is the running format for
the developer rehearsal (`make dev`), the [two-site test election](../organizer.md#run-a-complete-format-2-test-election)
and the default `safevote` verifier. The [test definition](../../SafeVote/Format2/TestDefinition.lean)
uses the integer suite, one Yes/No contest, public voter handles, hybrid
credentials, replacement by reissue and a sum tally. The guardian secrets
are public test material. Use fictional data only.

The chapters specify a wider protocol than the running software implements.
The tools use [one record format](../open-work.md#one-record-format).

| Draft capability | Current boundary |
| --- | --- |
| [Integer ballots](../assurance.md#offline-integer-ballot) | Offline preparation and public verification for contests without encrypted write-in text. |
| [Test-only ballot review](../assurance.md#one-shot-review-session) | A witnessed pre-close audit supplies the style, credential and next revision. [Named options](private-choices.md) map to the signed column order. Lean checks the signature and candidate against the reviewed prefix. |
| [Hybrid signatures](../assurance.md#signed-hybrid-ballots) | Checks a supplied current credential and both signature components. Eligibility and the authorized roll history must be established separately. |
| [Voter roll](../assurance.md#locked-roll-and-credential-succession) | Structural audit, personal membership and signed replacements at a witnessed checkpoint. The [bounded closed audit](../assurance.md#authenticated-counted-set) checks both quorums, signed decisions, fingerprints and the selected ballots through canvass. |
| [Definition](../assurance.md#pinned-definition-and-rules) | The first integer profile checks a pinned definition, authority separation, ordered rules and ballot styles. The [SVD1 audit](definition-wire.md) follows signed changes through a first recording. [SVA1](admission-wire.md) checks the complete roll and all admissions across revisions and reissues. [SVC1](amended-canvass-wire.md) covers decisions and both closes. [SVX1](amended-tally-wire.md) checks the resulting signed integer totals. |
| [Lock and recording](../assurance.md#signed-lock-and-recording) | Both record signatures, an independent election code, revision history and the exact ballot entry in a later witnessed view. The [integrated reader](../assurance.md#signed-ceremony-replay) derives the roster and keys from a pinned definition and the ordered signed ceremony. Private share transport remains open. |
| [Integer sum path](../assurance.md#signed-integer-tallies) | Reconstructs the encrypted products and checks the partition, signed count rows, guardian share proofs and totals against an extended witnessed log. The [local evidence packet](tally-wire.md) covers the unamended integer profile. |
| [Local count signer](#local-count-signer) | Guarded SQLite and PostgreSQL recorders can ask a separate test process to sign each contest row. It retains the verified signature for retry and confirms each append and the final compaction against the close ledger. |
| [Frozen count handoff](frozen-count-handoff.md) | A supervisor can change writers once on one reachable PostgreSQL primary after at least one contest row is confirmed and while at least one remains unsigned. Voting stays frozen. |
| [Observer history](observer-history.md) | In test mode, authenticate a witnessed SVA1 copy with a separately supplied observer code. Optionally check the signed collection time and witness quorum against one time window. |
| [Browser checks](../../wasm/README.md#use-the-experimental-format-2-verifier) | A separate Lean/Wasm module verifies binary encodings, inclusion and consistency proofs, signed checkpoints and recorded-entry receipts under pinned authority keys. [Recorded-ballot replay](../../wasm/README.md#recorded-ballot-evidence) and the [integer recount](../../wasm/README.md#recount-a-signed-integer-election) derive those keys from the pinned definition. |

The [bounded admission audit](../assurance.md#whole-roll-admission-audit) covers every handle and feeds the closed election checker. The bounded sum recount does not cover the open tally path, encrypted write-ins or exports.

The [voter site](../../ui/format2-voter/README.md) checks a private assignment
against a separately supplied digest before reading the election. A test
device signs outside the browser. The [candidate check](submission-wire.md)
validates the signed return against a witnessed prefix. The
[recording coordinator](../../remote/format2/coordinator.ts) commits witnessed
appends in [SQLite](../../remote/format2/store.ts) or
[PostgreSQL](../../deploy/postgres/format2.ts) and returns the original evidence
on an exact retry. The [offline checker](../../ui/receipt/README.md) compares a
saved receipt with the signed final record under independent pins.

The running workflow uses bounded [admission](admission-wire.md) and
[tally](tally-wire.md) packets. The tiled publication layout, signed
pre-inclusion promises and standalone inclusion receipts in [chapter 7](07-log.md)
remain draft requirements for that workflow.

`sv2` gathers every breaking change into one format. The encoding is
deterministic CBOR ([chapter 2](02-encoding.md)). The record is a tiled Merkle
log of content-addressed rows ([chapter 7](07-log.md)). Cryptographic
parameters are named by a *suite* ([chapter 1](01-notation-suites.md)); no part
of the format assumes a particular group, order size or scalar width. Every
digest that names, addresses or chains something is SHA-256; the hash behind a
proof's challenge belongs to the suite
([§3.1](03-context-hashing.md#31-the-hash-function)).

**What the format decides, and what it leaves.** The format decides the rules:
what each choice means, that every choice of an election is public in its
definition, and that anyone can check every step from the public record and
refuse a record that departs from what was declared. The election authority
decides which of the registered values its election uses, and the format has
no default ([§4.12 to §4.15](04-definition-policy.md#412-declared-choices)).

## How to read this

- Chapters are normative. The key words MUST, MUST NOT, SHOULD, SHOULD NOT and
  MAY are used as in RFC 2119 and RFC 8174.
- [`schema.cddl`](schema.cddl) is the machine-readable grammar (CDDL, RFC 8610).
  Where prose and schema differ, the prose governs until the schema is
  corrected; report the difference.
- Every hash and proof input is given byte-exactly in
  [chapter 3](03-context-hashing.md). An implementer should never have to guess
  a label or a field order.
- Claims in this draft carry a source mark where the evidence is not internal:
  no mark means checked against the primary text, which is named; *(estimate)*
  a calculation of ours; *(measured)* a measurement made for this
  specification, with its environment; *(rumour)* unconfirmed reporting,
  flagged as such. A claim that could not be checked against its primary text
  is not in this draft.
- The [decision record](15-decisions.md) gives, for each choice the draft
  makes, the options, the evidence and the reasoning.

## Pending clauses

A pending clause is a part of the text that is not fixed yet. Each is marked
in its chapter with a line that begins `PENDING(<id>)`. List them all with:

```
git grep -n 'PENDING(' docs/spec
```

Each entry below says what is asked, what is known, which options exist and
what would settle it, for a reader who has not followed the work.

| id | chapter | state |
| --- | --- | --- |
| `forward-secret-ballot` | [6](06-ballot.md), [13](13-trust.md) | open: no type chosen |
| `shuffle-algorithm` | [10](10-tally.md) | type decided; its text is open |
| `curve-suite` | [1](01-notation-suites.md) | suite decided; its tag and its text embedding are open |
| `voter-credential` | [5](05-roll-credentials.md) | types and derivation fixed; a pinned implementation and a device test are open |
| `comfort-thresholds` | [6](06-ballot.md) | bounds fixed; measurements on phones are open |
| `share-transport` | [9](09-guardians.md) | draft vector checked; compare the eventual RFC |
| `export-profile` | [10](10-tally.md) | open |
| `amendable-fields` | [4](04-definition-policy.md) | mechanism fixed; the table of stages is open |

### `forward-secret-ballot`

**Question.** Which ballot type lets anyone verify the count from the public
record and still keeps each vote secret after a later break of the encryption
group?

**Known.** The one registered type, `dl`, publishes ciphertexts that fix each
vote for anyone who can compute discrete logarithms, so a copy of the record
can be opened after such a break
([§13.4](13-trust.md#134-what-a-published-ballot-discloses)). Withholding
ballots from the public is excluded
([§4.15](04-definition-policy.md#415-what-no-definition-can-switch-off)). A
record cannot both fix each vote unconditionally and hide it unconditionally,
so a type with lasting secrecy has a count whose soundness is computational.
A type with lasting secrecy needs its own soundness statement. The
[current tally theorems](13-trust.md#132-what-the-proof-checks-establish-without-number-theoretic-assumptions)
assume specific openings and share properties.

See [what each of the five ballot designs lets voters and verifiers check](13-trust.md#what-each-ballot-design-lets-you-check).

**Options.** `commit`: a commitment per option in the public record, with
proofs that it is well formed, and its opening carried to the guardians under
a transport that survives the break; the public checks the product of the
commitments against the announced total. `dl-lattice`: a ciphertext split
between a discrete-log part and a lattice part, which needs a publicly
verifiable proof across both and a ballot a phone can make within the bounds
of [§6.9](06-ballot.md). Both identifiers are reserved in
[§6.3](06-ballot.md).

**What settles it.** A construction that meets the four conditions of
[§4.14](04-definition-policy.md#414-what-may-be-registered), with its sizes
and times on the reference low profile, and an outside review of its proofs.

### `shuffle-algorithm`

**Question.** The text of the registered shuffle type `tw-rows`: the bytes of
`proof` in a `mix-row`, the `mix` hash input, and the points below, on which
the repository's implementation and this draft differ.

**Known.** The type is decided
([decision D27](15-decisions.md#d27-shuffle-type)): the proof of Terelius and
Wikström, widened to rows under one permutation. The repository's shuffle
(`engine/shuffle.ts`) proves and verifies it on the integer suite, following
the pseudo-code of Haenni, Locher, Koenig and Dubuis; it keeps a stage's
output in memory and has no decoder for the bytes of a proof. What an
accepted proof rests on is in
[§13.5](13-trust.md#135-what-a-proof-of-shuffle-rests-on).

**Implementation decision.** Voting builds may use only a shuffle verifier in
the shared Lean core. [SHUFFLE-03](../open-work.md#shuffle-03) covers its
independent vectors and proofs. Until then, keep the TypeScript experiment
for generating and comparing research vectors, with its existing tests and
measurement tool. Add no new shuffle features to the experiment.

**Options, point by point.**

1. *Challenge width.* This draft's rule is the full-width `h2s` of
   [§1.5](01-notation-suites.md#15-the-suite-hash-and-hash-to-scalar), and it
   stands. The implementation reads 128 bits; the full width costs its
   verifier about 12 % more for rows of one ciphertext and about 25 % more for
   rows of a hundred *(estimate)*.
2. *Stage numbering.* [§10.2](10-tally.md) numbers stages from 0; the
   implementation numbers from 1 and refuses 0.
3. *The context of a mix.* Proposed: the election code, the contest and the
   canvass root, so that nobody can work on the generators before the canvass
   closes. [§10.2](10-tally.md) binds a mix through the election code and the
   unit digest today.
4. *The proof form.* As built, or with one more element per row so that the
   verifier can batch the equations that link the rows: 512 bytes more per row
   on the integer suite, and about 220 multiplications per row in place of 547
   for rows of one ciphertext *(estimate)*.
5. *The hash inputs.* [§3.1](03-context-hashing.md#31-the-hash-function)
   encodes the fields of a hash as one deterministic-CBOR array, and
   [§3.3](03-context-hashing.md#33-per-proof-hash-inputs) makes the
   ciphertexts of a stage fields of the challenge themselves. The
   implementation prefixes each field with its length and enters the two lists
   through digests of their rows.

**What settles it.** A decision on each point, with a measurement where one
applies; then the clause text and test vectors; and a Lean statement that the
opened ballots are the counted ballots when the proof's statement holds. The
reserved type `hash-only` needs an exact text and its cost before it can be
registered.

### `curve-suite`

**Question.** Two parts of the suite `sv2-p384-sha512`
([§1.4](01-notation-suites.md#14-the-suite-registry)): the domain separation
tag of its hash-to-group, and how the bytes of a write-in become points.

**Known.** The suite is decided
([decision D6](15-decisions.md#d6-curve-suite)): the curve, its encodings, its
hash and the RFC 9380 suite are fixed. RFC 9380 requires a tag ("Tags MUST
have nonzero length", §3.1) and gives as a reasonable choice the form
`QUUX-V<xx>-CS<yy>-<suiteID>`; the proposal here is
`SV2-V01-with-P384_XMD:SHA-384_SSWU_RO_`. Until the tag is fixed the suite has
no readiness base and no open path; until the embedding is fixed it has no
contest with the write-in mode `counter` or `open`.

**Options for the text.** The embedding of the integer suite
([§6.7](06-ballot.md)), two bytes per ciphertext as an exponent, which works
in any group; or the text placed in the x-coordinate of a point with a
counter byte, about 46 bytes per ciphertext, where the number of tries
depends on the text.

**What settles it.** Two implementations of the hash-to-group that agree with
each other under the tag and with the vectors of RFC 9380, Appendix J.2.1,
under the tag of that appendix; and an implementation of the embedding with
its tries and its timing measured.

### `voter-credential`

**Question.** Which script implementation of ML-DSA-65 a client pins where
the browser has none; and whether the `prf` output of a passkey is the same on
every device of its provider.

**Known.** The credential types, the derivation of the key from the `prf`
output and the admission rule for platform types are fixed
([§5.3](05-roll-credentials.md)). Of two browser engines measured, one has
ML-DSA and one has not; the script signature is inside the time bound, is not
constant-time, and is bounded by the P-384 half and by the intake's check.
The `prf` output is the same by the WebAuthn text, by the FIDO exchange format
and in Chromium's sync; for Apple's keychain only an engineer's statement in a
forum was found ([decision D4](15-decisions.md#d4-voter-credential)).

**Options.** Pin an existing library after review; write the lattice part in
WebAssembly with constant-time arithmetic; or use only what the engine
provides and leave other voters to `voter-hybrid` in a native client.

**What settles it.** A review of the pinned code, and a test of the `prf`
output on two devices of each passkey provider.

### `comfort-thresholds`

**Question.** Are the bounds on the voter's wait met on real phones?

**Known.** The bounds are fixed ([§6.9](06-ballot.md)). They were measured on
a laptop slowed sixfold, a stand-in for a low-end phone and not a phone:
`sv2-p384-sha512` meets the bound for the typical reference ballot and
exceeds it by up to half for the longest; the integer suite is outside both.
The measurements used an earlier layout with one extra column per contest.

**Options to shorten the wait.** Seal and check each contest in the
background as the voter leaves it; combine the multiplications of the
device's own check of the ballot.

**What settles it.** Both reference ballots sealed and checked on named
phones, in the encoding of `sv2`.

### `share-transport`

**Question.** The transport `hpke-mlkem1024-p384` is pinned to a draft
([§9.3](09-guardians.md)). Do the published bytes stay the same?

**Known.** HPKE is RFC 9180. The hybrid KEM is defined in
draft-ietf-hpke-pq-05, with a test vector; the IANA registry lists its
identifier with a reference to version 04 of the draft. The [transport rehearsal](../../clients/go/guardiantransport/README.md) reproduces A.6 and opens a separate election-specific vector across two implementations.

**What settles it.** The draft's publication as an RFC and a test vector of
[chapter 14](14-test-vectors.md) that agrees with it. If a byte changed, a new
token is registered.

### `export-profile`

**Question.** The byte-exact rendering of each exported file: results
(NIST SP 1500-100), cast vote records (SP 1500-103), the print file, the
participation list and the event log ([§10.4](10-tally.md)).

**Known.** A verifier writes an export from the record and compares digests;
it never parses one. The definition takes its names from the NIST formats.

**What settles it.** The mapping written together with the export code, with
vectors. Until then a verifier checks the signatures of an `export-row` and
reports the file as not compared.

### `amendable-fields`

**Question.** Which field of a definition may change at which stage after the
lock ([§4.10](04-definition-policy.md#410-what-may-change-and-when)).

**Known.** The mechanism is fixed: a signed `definition-amend` row, the state
a ballot names, and the effect on parts already cast
([§4.9](04-definition-policy.md#49-amendments-after-the-lock)). So is the
list of what never changes. The other cells of the table are a first
proposal.

**Options.** One table for every election, or a table per jurisdiction
carried by a preset; and kinds of amendment, each with its own signers and
effects. The project's study of the choices an election authority makes,
which its list of open work (`docs/open-work.md`) describes, has a fuller
proposal in its section 3.

**What settles it.** Election officials and counsel, by jurisdiction where
the law differs.

## Open review points

Points that are not tied to one clause. None of them stops a reader from
following the draft; each needs a decision or a piece of work before the
format is declared stable.

1. **The policy registry.** *Question:* which further rules become declared
   fields, which pairs of values a definition may not combine, and how a
   choice that a verifier cannot fully check is marked. *Known:* the principle
   and the present fields are in
   [§4.12](04-definition-policy.md#412-declared-choices), where four rows are
   marked as not fully checkable from the record. Two things are written at
   the producer's discretion today and are not declared: which fingerprints a
   close carries ([§8.1](08-lifecycle.md)) and which exports the canvass
   publishes, the participation list among them ([§10.4](10-tally.md)). A
   definition may also list no cast-as-intended method. *Proposals:* sections
   1 and 5 of the study named under `amendable-fields`. *Settles it:* for each
   field, the conditions of
   [§4.14](04-definition-policy.md#414-what-may-be-registered).
2. **A quorum threshold at or below half.** *Question:* should a definition be
   refused when a witness or canvass threshold is not above half its members?
   *Known:* two differing closes then need no member to have signed both
   ([§13.7](13-trust.md#137-what-each-declared-choice-rests-on)); the Lean
   [checkpoint theorems](../../SafeVote/Log/Quorum.lean) cover general
   thresholds. *Options:* a validity rule, or the choice left to the authority
   and shown in the rule list. *Settles it:* a policy decision and a proof for
   the two kinds of Format 2 close.
3. **A wrong style or unit on the roll.** *Question:* how is a voter moved to
   another style after the lock? *Known:* a `roll-amend` replaces a credential
   and nothing else ([§5.4](05-roll-credentials.md)). *Options:* a second kind
   of roll amendment, with an effect on ballots already cast; or a decision
   per contest at the canvass. *Settles it:* the same work as
   `amendable-fields`.
4. **Complaints in the key ceremony.** *Question:* how is it shown who was at
   fault when a share does not pass its check? *Known:* the sender's signed
   digest fixes what was sent, and the ceremony is abandoned
   ([§9.2](09-guardians.md)). *Options:* the sender publishes the share, or
   the recipient discloses the transport key of the abandoned ceremony.
   *Settles it:* a written ceremony procedure.
5. **The three-part signature.** *Question:* is the composition of
   `mldsa65-p384-slh192s` sound as specified? *Known:* its first two parts
   are the composite of RFC 10073, with the ECDSA part at a fixed width;
   adding a third part over the same bytes under its own context is this
   specification's construction ([§5.2](05-roll-credentials.md)). *Settles
   it:* an outside review, or a standard that defines such a composite.
6. **Lean for the new primitives.** *Question:* what do the verifier's
   theorems stand on in `sv2`? *Known:* the running ballot and tally
   checks instantiate the integer suite with SHA-256. For P-384 the associativity of the group
   law and the number of points are not proven, which is why a verifier may
   add the check of
   [§13.10](13-trust.md#1310-which-suites-answer-which-adversary); the
   random-oracle step is not formalised
   ([§13.2](13-trust.md#132-what-the-proof-checks-establish-without-number-theoretic-assumptions)).
   *Settles it:* the proofs, or the run-time checks stated as such.
7. **Timing on the voter's device.** *Question:* how much do the timings of
   script arithmetic disclose, and is constant-time code needed before a
   release? *Known:* [§6.9](06-ballot.md), limit 2. *Options:* constant-time
   field arithmetic in WebAssembly; the engine's own primitives where they
   exist. *Settles it:* a timing experiment on the sealing path.
8. **Platform authenticators that offer only RS256.** *Question:* what does a
   voter with such a device use? *Known:* no RSA type is registered, so a
   `webauthn-*` credential is not available there
   ([§5.3](05-roll-credentials.md)); the hybrid types are. *Settles it:* a
   test of the `prf` extension on those authenticators.
9. **Body limits.** *Question:* are the limits of [§2.6](02-encoding.md)
   right, and should a count row be split into chunks as the output of a mix
   is? *Known:* the values are estimates for the registered types. *Settles
   it:* a synthetic record of county size.
10. **Reserved and not specified.** The encrypted voter tag for hidden
    replacement ([§8.5](08-lifecycle.md)), the methods `mailed-codes` and
    `second-device-deniable` ([§11.3](11-cast-as-intended.md)), counting of
    ranked contests under encryption ([§6.6](06-ballot.md)), list systems
    ([§4.7](04-definition-policy.md)) and the shuffle type `hash-only`
    ([§10.2](10-tally.md)). Each is named so that adding it later is additive.
11. **Test vectors.** [Chapter 14](14-test-vectors.md) separates the existing
    fixtures from the full conformance plan. A second verifier written from
    this text alone is the test of the text.

## Chapters

1. [Notation, conventions and suites](01-notation-suites.md)
2. [Canonical encoding and rows](02-encoding.md)
3. [Context chain and hash inputs](03-context-hashing.md)
4. [Election definition and policy](04-definition-policy.md)
5. [Roll, credentials and eligibility](05-roll-credentials.md)
6. [The ballot](06-ballot.md)
7. [The log](07-log.md)
8. [Lifecycle, closes and the counted set](08-lifecycle.md)
9. [Guardians](09-guardians.md)
10. [Tally paths](10-tally.md)
11. [Cast-as-intended and disputes](11-cast-as-intended.md)
12. [Refusal codes and verification steps](12-verification.md)
13. [Trust assumptions](13-trust.md)
14. [Test-vector plan](14-test-vectors.md)
15. [Decision record](15-decisions.md)

A reader new to the system should read the plain-language
[How it works](../how-it-works.md) first, then chapters 1, 2, 4 and 6.

## Local count signer

In the [opt-in rehearsal](../recovery.md#run-the-local-count-signer), a
supervisor binds a [local pipe](../../remote/format2/count-signer-pipe.ts) to
one writer and generation. Each request carries a fresh nonce. The reply
carries the request’s SHA-256 digest. The signer reconstructs the count
request from the approved close and guardian evidence. Before granting a signing
slot, Lean checks the SHA-256 digest of the canvass record key at index
zero against the configured digest and requires a canvass threshold of one.
[Key enrollment](../../SafeVote/Format2/CountKey.lean)

If a reply is lost, an authorized retry can recover the exact retained
row. A grant with an unknown signing outcome blocks another key call and
completion of the fence. The signer checks the ordered rows and whether
the recorder has combined them into a single batch. Its acknowledgment
covers the close ledger. The recorder checks the primary database.
[Signing, fencing and recovery](count-signer-fencing.md)

A [supervised handoff](frozen-count-handoff.md) can move a stopped
guarded count between two logins on the same PostgreSQL primary. The
signer must have confirmed the first *k* of *n* contest rows, with
**1 ≤ k < n ≤ 256**, and issued no further grant. The supervisor checks
every signed row, obtains an independent transfer decision and activates
the successor only after the primary, close ledger and signer agree.
The successor reuses those rows and finishes the remaining contests.

The rehearsal shares an operating-system account. It relies on the
supervisor to exclude other writable copies and protect the original
signer’s latest checkpoint and the transfer decision against rollback.
Deployment still needs isolated key custody and a network protocol
that authenticates the writer and its generation. Recovery after loss
of the primary remains open.
