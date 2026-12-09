# 15. Decision record

Each decision: the options, the evidence with source marks (README §How to
read), and the choice. Short and factual. Decisions the owner must make, or that
only evidence not yet in hand can settle, are in §Left to the owner and in the
pending clauses.

## D1. No fixed sizes; curve size open {#d1-no-fixed-sizes}

**Options.** Assume 256-bit curves and 32-byte scalars (as `sv-box-1`'s box-wire
does for its proofs); or make all sizes suite parameters.

**Evidence.** The owner's direction: "increase the ECC size … but obviously also
hybrid combine with lattice", and the threat model "weakening of RSA2048 and
ECC256 as well as P=BQP … defend against both". On the ECC-weakening discussion
itself, established before citing, rumour marked:
- ePrint 2026/3187, "A Subexponential Time Algorithm for Elliptic Curve Discrete
  Logarithm" (received 2026-12-03): an asymptotic classical algorithm; its own
  abstract places the crossover with Pollard rho "far beyond the group sizes of
  deployed curves such as NIST P-256, NIST P-521, and Ed25519". No concrete
  break.
- A US advisory of 2 December 2026 telling national-security-system operators to
  accelerate post-quantum migration and to inventory DSA, EdDSA and elliptic
  curves other than P-384 and P-521, and naming RSA-3072 or P-384 for roots
  *(secondary reporting; the advisory PDF not read by me)*.
- A machine-learning preprint (arXiv 2512.12483, "Mage") reported as cracking
  ECC; its own results show memorization, not a solver *(rumour; overstated in
  coverage)*.
- Cost figures around 2^85 operations for a 256-bit curve, and claims of a
  practical break, are secondhand and disputed by named cryptographers
  (Kobeissi: "partially weakened without being broken outright"; Nick: the case
  is "thin"; Joyce: ECC "remains solid") *(rumour)*.
- On the quantum side, the Anthropic lattice papers (30 November 2026) are a
  quantum quasi-polynomial algorithm, asymptotic and impractical at ML-KEM /
  ML-DSA parameters (the review group estimates > 2^1000 operations against the
  smallest sets); its recommendation is to "use hybrids that combine schemes
  built on different mathematics" *(secondary reporting)*.

**Choice.** No numeric width is a constant of the format; order size, element
and scalar widths, hash-to-scalar (by wide reduction) and hash-to-group all
belong to the suite (§1.3). The response does not depend on the rumour being
true. PENDING(curve-suite): the second suite's curve and size come from the
benchmark (P-256, ristretto255, P-384, P-521, a 448-bit group).

## D2. Arrays, not maps {#d2-arrays-not-maps}

**Options.** CBOR maps with named keys; or positional arrays.

**Evidence.** RFC 8949: a map with duplicate keys "is not valid, and thus …
causes indeterminate decoding" (§3.1); a protocol "MUST define what to do when a
receiving application sees multiple identical keys" and "MUST NOT specify that
changing the key/value pair order in a map changes the semantics" (§5.6). The
parallel codec proves a round-trip and a uniqueness theorem; arrays have no
key-ordering or duplicate-key case.

**Choice.** Arrays only; four CBOR major types (uint, bstr, tstr, array);
booleans as uint 0/1; optionals as a 0-or-1 array; enums as ASCII tokens. I did
not need negative integers, maps, null, booleans-as-simple-values, floats or
tags; none is used. (Note for the builders: if the lattice ciphertext or
signature encodings turn out to want a map or a negative integer, that is a
request to widen the subset — raise it rather than work around it.)

## D3. Text normalisation {#d3-text-normalisation}

**Options.** The verifier normalises to NFC (needs Unicode tables); or producers
normalise and the verifier checks bytes only.

**Evidence.** RFC 8949 and RFC 8785 do not normalise Unicode — RFC 8785 "Unicode
normalization is not applied, so strings are preserved as-is"; the dCBOR draft
*does* require NFC *(memory)*. Every binding is over bytes, and the Lean verifier
has no Unicode tables.

**Choice.** A producer rule: text MUST be NFC; the verifier checks well-formed
UTF-8, forbidden control characters and length only; tokens are ASCII compared
bytewise; write-in grouping after opening is by byte equality with any merge
recorded as a canvass decision.

## D4. Device key or passkey as the voting key {#d4-voter-credential}

**Options.** (a) a voting key of our own type, kept behind the passkey via the
PRF extension (what [`remote/vault.ts`](../../remote/vault.ts) does today:
PRF → HKDF-SHA-256 → AES-256-GCM wraps the key; UV and PRF required); (b) the
passkey's own WebAuthn signature over the ballot.

**Evidence.** The owner: defend against both adversaries; "No need to push beyond
what phones can do … without lower user comfort"; "Passkey standards will be
upgraded by their designers … we are consumers instead of creating a second
standard." Code fact (coordinator-checked): today the passkey signs nothing the
system verifies; the voting key is our own file. WebAuthn Level 3 confirms the
PRF extension (§10.1.4, over CTAP2 hmac-secret §16.17.1.2) and the assertion
verification path (§5.8.1.2 "Limited Verification Algorithm", §7.2) — so (a) is
feasible on current phones and (b) forces the verifier to parse a WebAuthn
assertion, including the JSON `clientDataJSON` *(section anchors confirmed;
field-level detail from general knowledge, marked (memory) in [chapter 5])*.
Shape (b) today rests on ES256 (P-256) alone; shape (a)'s vote signature is our
hybrid, answering both adversaries, with no change for the voter.

**Choice.** Default `voter-hybrid-prf` (shape a). `voter-hybrid` for native
clients. `webauthn-<cose-alg>` (shape b, `webauthn-es256` today) is registered
under the platform-credential exception but not default, and strengthens as a
COSE registry entry when platforms upgrade. The exposure of (b) is assessed in
[§13.5](13-trust.md#135-the-platform-credential-exception-assessed).
PENDING(voter-credential), capped by PENDING(comfort-thresholds).

## D5. Encoding

Settled by the owner: deterministic CBOR, no compatibility to keep. Recorded as
the four-type subset of §2.1. The rejected alternative is a strict JSON subset
under RFC 8785 (JCS): it keeps text tooling but is larger, limits numbers to
IEEE-754 doubles, and has a harder uniqueness proof.

## D6. Second suite / group

Keep the integer 4096-bit group as the fully proven reference suite
`sv2-int4096-sha256`. Add an elliptic-curve suite for short ballots and phones;
its curve and size are PENDING(curve-suite) on the benchmark. Evidence for a
curve at all: ballots about six times smaller and an order of magnitude less
work *(estimate)*; NIST and EU catalogue coverage *(helper)*; shared arithmetic
with platform credentials. The owner's size direction (D1) means the second
suite may not be a 256-bit curve.

## D7. No RSA {#d7-no-rsa}

**Options.** Keep an RSA type "for compatibility" (as the report suggested); or
drop RSA entirely.

**Evidence.** There is no compatibility to keep (owner). EU catalogues no longer
list RSA-2048 as agreed *(helper)*; NIST IR 8547 deprecates RSA after 2030; the
December 2026 advisory names RSA-2048 among what to inventory *(secondary)*; the
threat model names RSA-2048 as first to fall.

**Choice.** No RSA signature or transport type in `sv2`. Every role we control
defaults to a hybrid; RSA-PSS-2048 (all roles today) and RSA-OAEP (share
transport today) are both dropped.

## D8. Signature registry

Per-role default is a combination that needs every family in it to fall (a
classical + a lattice signature, both verifying); long-lived record-level
signatures may be three-part (curve + lattice + hash-based). A hybrid is one
registry entry whose parts all verify. Covers voter, issuer, reviewer,
intake/log, witness, canvass and guardian-identity roles. Concrete algorithms
PENDING(signature-registry). Evidence: the Anthropic-lattice review group and the
December advisory both recommend hybrids across different mathematics
*(secondary)*; NIST IR 8547; C2SP already defines ML-DSA-44 cosignatures.

## D9. Ciphertext registry

Typed ciphertexts, so a hybrid (discrete-log + lattice) type and a
commitment-consistent everlasting-privacy type are each one registry entry.
Concrete types PENDING(ciphertext-registry). Evidence: harvest-now-decrypt-later
(IR 8547); everlasting-privacy constructions *(memory)*.

## D10. Witness format and signature types

C2SP `tlog-checkpoint`/`tlog-cosignature` over `signed-note`, as [chapter 7](07-log.md)
specifies (verified against the current editor's copies). A witness is a role we
control, so its cosignature is a hybrid, realised without inventing a format: two
C2SP cosignature lines per witness (one ML-DSA-44 `0x06`, one classical), both
required. Evidence: C2SP recommends ML-DSA-44 "for new deployments"; signed-note
defines the type bytes.

## D11. Guardian thresholds

`2 ≤ k ≤ n`, per election. First-use default n = 5, k = 3. An affiliation rule:
no one affiliation holds k or more shares. Evidence: CNIL minimum three
holders/two needed *(helper)*; the Swiss four-components-one-honest model; the
Basel-Stadt March 2026 availability incident *(search summary)*; ElectionGuard
parameters.

## D12. Default US integration

Open path with a verifiable shuffle, paper remake by the county's duplication
board, signed cast vote records, and the sum cross-check (C6) for vote-for-N
contests. Evidence: the HAVA paper-record rule *(helper)*; the joint federal
guidance ("printed or remade as a paper record"); Colorado Rule 16.2.6
duplication; draft VVSG 2.1's paper record in E2E verification; NIST 2026 expert
interviews; VoteSecure's print-to-ballot-blank plan. All read by me except as
marked.

## D13. Replacement for a first use

Support both office-mediated `reissue` (void and reissue, as with a mail ballot)
and self-service `last-counts`, chosen per jurisdiction; `precedence` a required
declared field with no engine default; hidden replacement reserved via the
encrypted voter tag (F2). Evidence: VoteAgain (revoting protects only if
replacement is hidden); the project's private-replacement note; CoE standard 25;
OEV one-vote-per-credential *(helper)*.

## D14. Contest scope of a first use

Core conformance class: plurality and n-of-m candidate contests, measures and
retention; write-in modes `registered` and `open`; sum path and open path with
the cross-check. Ranked contests specified ([chapter 6](06-ballot.md)) but
outside the core class; list systems reserved (B6). Evidence: the master plan's
design cases (Kanawha County WV; Spain lists and Ireland STV as research cases);
VVSG 1.1.8.

## D15. What is published, for how long

Three classes ([chapter 7](07-log.md)): long-term public (definition, roll root
and counts, checkpoints and cosignatures, ceremony record, tally rows,
post-shuffle ciphertexts, opened ballots, count certificates, exports); public
during the canvass then pruned from public serving (pre-shuffle ballot bodies
with voter tags, roll leaves, decisions, amendments, mix inputs), retained
offline until the archive date; never public (the eligibility file). Dates are
absolute times in `policy.retention`; a US preset archive is 22 months
(52 U.S.C. 20701 *(helper)*). Evidence: VVSG 10.1-A; GDPR Art. 5/17/25 and the
EDPB 2026 guidance *(helper)*; OEV Annex 12.8; the C2SP pruning-policy rule.

## D16. Share transport

Off RSA-OAEP. Reference integer suite: hashed-ElGamal in the group; curve suite:
HPKE (RFC 9180). Default is a hybrid KEM (discrete-log + lattice) so long-term
share secrecy answers adversary (b). PENDING(share-transport).

## D17. Cast-as-intended default

Default is the committed draft check; the second-device inclusion check uses the
witnessed log. A post-cast check of the cast ballot with its seed is **not**
offered (it would let a voter prove selections; VVSG 9.1.6-E item 2, CoE
standard 23) until hidden replacement exists. `mailed-codes` and
`second-device-deniable` reserved as ids. Evidence: VVSG 9.1.6-C/-D; Estonia's
verification app *(helper)*; OEV Art. 5(2)(a); Müller–Truderung deniable variant
*(abstract)*.

## D18. Mathlib

The abstract-suite and random-oracle proofs may use Mathlib in a side package;
the verifier binary keeps zero dependencies. (Report decision 7; no format
effect.)

## Left to the owner {#left-to-the-owner}

- **The glossary line "A passkey is never the voting key."** Using the
  `webauthn-*` credential type (shape b) makes a passkey the voting key, which
  contradicts that public term. The default (shape a) keeps the line true.
  Changing a public term is a copy decision; left to the owner.
- **Outside examination and the licensing statement.** Commissioning an
  independent examination and verifier, and preparing the EAC intellectual-
  property statement, involve money and outside parties.
- **Publishing / piloting.** Which jurisdiction, and declaring the format stable,
  are the owner's and need a pilot.
- **Widening the CBOR subset**, if the lattice encodings need it (D2) — a
  one-line confirmation, routed through the coordinator.

The pending clauses (README) are **not** owner decisions: each is assigned to a
parallel agent (benchmark, shuffle prototype, post-quantum study) and settled by
its evidence.
