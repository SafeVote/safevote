# 5. Roll, credentials and eligibility

## 5.1 The roll

The roll is the list of who may vote. Its public form is one Merkle tree and a
small head.

**Leaves.** A `roll-leaf` is

```
[handle, credentialId, styleId, unitId, category, regCommit]
```

- `handle` is a 32-byte random **voter handle**: a stable pseudonym for one roll
  entry, independent of any key. Ballots count per handle, not per key, so a
  credential can be replaced without changing who the voter is (§5.4).
- `credentialId` is the id of the voter's credential at lock (§5.3).
- `styleId`, `unitId` are the voter's ballot style and reporting unit.
- `category` is the ballot category token (the SP 1500-100 count types include
  `uocava`, `absentee`, `absentee-mail`).
- `regCommit` is a salted commitment to the voter's registration-record id, so
  an auditor with access to the voter file can sample entries without any
  identifier appearing in the public record.

`handle`, `credentialId` and `regCommit` are derived as
[§3.6](03-context-hashing.md#36-derived-identifiers-and-commitments) states.

**Order.** Leaves are ordered first by unit, in the order of the definition's
`units` list, and within a unit by handle, ascending as byte strings. The
leaves of one unit are therefore one contiguous range of leaf indices. Handles
MUST be distinct across the whole roll; the roll is non-empty; no authority
key appears as a credential.

**Tree.** The roll tree is one RFC 6962 Merkle tree over the encoded leaves in
that order: a leaf hash is `SHA-256(0x00 ‖ enc(leaf))`, a node
`SHA-256(0x01 ‖ left ‖ right)`. There are no per-unit trees.

**Head.** The `roll-head` is

```
[size, root, ranges, keySalt]
```

`size` is the number of leaves and `root` the tree's root. `ranges` has one
entry `[unitId, start, count]` per unit of the definition, in the definition's
order, units without voters included with `count` 0; the first `start` is 0,
each later `start` is the previous `start + count`, and the counts sum to
`size`. `keySalt` is 32 random bytes the issuer publishes when enrolment opens
(§5.3). The body digest of the head enters `H_R`
([§3.2](03-context-hashing.md#32-the-context-chain)), so the election code
fixes the size, the root, every range and the salt.

**Reading and proving a per-unit count.** The number of voters of a unit is the
`count` of its range in the head, which the election code fixes. That the head
tells the truth is checked in two ways. A verifier with the whole roll checks
that every leaf in a unit's range names that unit, that handles ascend within
each range and are distinct across the roll, and that the leaves hash to
`root` (step 5 of [chapter 12](12-verification.md)). Anyone who wants one unit
only fetches the leaves of its range and the sibling hashes along the range's
two borders — a number of hashes logarithmic in the roll size — recomputes
`root`, and checks the same conditions for that range. The counts can then be
compared with published registration statistics.

**Standalone unit proof.** The verifier takes the definition’s ordered
unit IDs, the authenticated roll-head body digest, the exact head body, and
the requested unit ID separately. The election context binds the head digest
through `H_R` (§3.2). The proof has no signature of its own. Its canonical
CBOR encoding is `[leaves, borders]`. Each leaf is a byte string holding
one complete encoded roll leaf. Each border is a 32-byte subtree hash.

Select the requested unit’s `[start, start + count)` from the checked head.
Visit the RFC 6962 tree from the root, left child before right. For a subtree
wholly outside the interval, consume exactly one border hash. For a subtree
wholly inside it, compute the tree hash of its actual leaf bodies in order.
At a partial overlap, split at the largest power of two strictly below the
subtree size and hash the two child results. The proof MUST supply exactly
the selected count of leaves and exactly these border hashes in visit order.
Every leaf MUST name the selected unit, with handles strictly increasing.
The reconstructed root MUST equal the root in the pinned head.

A full range has no border hashes. For an empty unit in a nonempty roll,
the entire tree is outside the interval: supply zero leaves and one border
equal to the pinned tree root. Its zero count and start come from the head.
A roll of size zero is invalid. The reader checks positions and handle order
within the disclosed unit. Detecting a repeated handle in another unit
requires the full roll. The standalone reader bounds the proof to 16 MiB and
each leaf to the existing 1 MiB body limit. A 64-bit tree has at most 128
border hashes across its two boundary paths. [Lean verifier and position
theorem](../../SafeVote/Format2/RollRange.lean) · [Independent root and border
vectors](../../tests/RollEvidence.lean)

**Serving.** The roll is served in the tile layout of the log
([§7.2](07-log.md)) under `roll/`, with the head at `roll/head`, so a range of
leaves is fetched as tiles. It is **not** a log: it has no checkpoint and no
cosignatures of its own, and nothing is ever appended to it. Its head is fixed
by the election code, and a change after lock is an amendment row in the
election's log (§5.4).

## 5.2 Signatures

### What is signed

A signature of a row is made over the row's **signing input**, the byte string
whose SHA-256 is the row's id ([§2.4](02-encoding.md)):

```
M = "sv2/id" ‖ 0x00 ‖ enc([context, type, version, statement])
```

So a signature covers the statement itself and never a 32-byte digest of it,
and it covers no signature bytes. Where another chapter says that a key signs
a row, an id or the tracker, this is what it signs. The one exception is a
platform credential (§5.3), whose device signs a challenge of 32 bytes: there
the challenge is the tracker.

### How a row carries its signatures

A signature is a byte string whose length and layout are fixed by the type of
the key it is checked under. The verifier takes the type from the declared
key, never from the signature, and refuses any other length. Every key is
declared: in the definition's `authorities`
([§4.4](04-definition-policy.md)) or, for a voter, in the credential the roll
names. The last element of a signed body is

- one signature, where one named key signs: the voter's credential, the
  intake, a guardian (the row names the guardian's index);
- `[issuerSig, reviewerSig]`, in that order, where the issuer and the reviewer
  sign;
- `[key, sig]`, where one member of a quorum signs: `key` is the index of the
  member in the quorum's list, from 0;
- a list of such `[key, sig]` pairs, where a quorum signs: in ascending order
  of `key`, without repeats, at least `threshold` of them, and every one MUST
  verify.

A verifier checks a signature under the declared key and under no other.

### The registry

Every role this specification controls — issuer, reviewer, intake, witness,
canvass, guardian, and the voter's own key — signs with a combination that
holds as long as one of its families holds. No role rests on RSA or on a
256-bit curve; no RSA type exists in `sv2`
([decision record](15-decisions.md#d7-no-rsa)).

| `sigtype` | class | parts, in order | public key | signature |
| --- | --- | --- | --- | --- |
| `mldsa65-p384` | row | ML-DSA-65 (FIPS 204); ECDSA on P-384 with SHA-384 (FIPS 186-5) | 1,952 + 97 = 2,049 bytes | 3,309 + 96 = 3,405 bytes |
| `mldsa65-p384-slh192s` | record | the two parts above; SLH-DSA-SHA2-192s (FIPS 205) | 2,049 + 48 = 2,097 bytes | 3,405 + 16,224 = 19,629 bytes |

A public key and a signature are the concatenation of their parts in that
order, each part at its fixed width: the ML-DSA-65 public key and signature as
FIPS 204 encodes them; the P-384 public key as the uncompressed point,
`0x04 ‖ X ‖ Y`; the ECDSA signature as `r ‖ s`, each a 48-byte big-endian
integer with 1 ≤ r, s < n; the SLH-DSA public key and signature as FIPS 205
encodes them. For the P-384 component only the uncompressed tag `0x04` is
accepted. Reject hybrid tags `0x06` and `0x07` even when their parity bit
agrees with the supplied Y coordinate.

**The two-part type** is the composite `id-MLDSA65-ECDSA-P384-SHA512` of
RFC 10073, with its message representative, label and context handling
unchanged (RFC 10073, §2.2 and §3.2). For a message M and a context `ctx`:

```
M'       = Prefix ‖ Label ‖ len(ctx) ‖ ctx ‖ SHA-512(M)
Prefix   = "CompositeAlgorithmSignatures2025"            32 ASCII bytes
Label    = "COMPSIG-MLDSA65-ECDSA-P384-SHA512"           ASCII
mldsaSig = ML-DSA-65.Sign(sk, M', ctx = Label)           FIPS 204, Algorithm 2
ecdsaSig = ECDSA-P384-SHA384.Sign(sk, M')
```

`len(ctx)` is one byte. The context is ours:

```
ctx = "sv2/" ‖ sigtype ‖ "/" ‖ label
```

with `label` the type token of the signed row, or `checkpoint` for a line of a
checkpoint ([§7.4](07-log.md)). A signature made for one type or one kind of
row therefore never verifies as another. A signer uses the hedged variant of
ML-DSA, which FIPS 204 makes the default.

**The bytes differ from the RFC in one place.** RFC 10073 carries the ECDSA
part as a DER `Ecdsa-Sig-Value` (its §4); `sv2` carries the fixed-width
`r ‖ s`. The format allows one encoding per value, the browser's cryptography
interface produces and accepts this form, and no verifier then needs an ASN.1
parser. The conversion is exact in both directions: the RFC's signature is
`mldsaSig ‖ DER(SEQUENCE { INTEGER r, INTEGER s })`, with each integer in its
shortest two's-complement form, and ours is `mldsaSig ‖ r ‖ s` with each
integer left-padded to 48 bytes. The public key has the same bytes in both.
The test vectors of the RFC's Appendix E apply after that conversion.

**The three-part type** adds a hash-based signature over the same bytes. Its
first two parts are computed as above with the three-part type's own token in
`ctx`, and its third part is

```
slhSig = SLH-DSA-SHA2-192s.Sign(M', ctx = sigtype, sk)   FIPS 205, Algorithm 22
```

in the hedged variant. No standard defines a three-part composite; this one
follows the pattern of RFC 10073 and is specified here.

**Rules.**

1. Every part MUST verify; a signature with one failing part is invalid.
2. The component keys of a key are generated for that key and are never used
   alone, in another type or in another key: "key reuse MUST be avoided"
   (RFC 10073, §9.3). No public key and no part of one appears twice in a
   definition ([§4.6](04-definition-policy.md), rule 7).
3. A composite signature is not strongly unforgeable. The RFC: "an ECDSA
   signature can be trivially modified to produce a different signature that
   is still valid for the same message", parts of two signatures on one
   message can be recombined into a third, and "applications where SUF-CMA
   security is critical SHOULD NOT use Composite ML-DSA" (§9.2.2). Nothing in
   `sv2` is therefore identified, counted or deduplicated by signature bytes.
   A row is its statement ([§2.4](02-encoding.md)): the intake answers a
   second body with the id of a logged row by the receipt of the first and
   stores nothing ([§7.5](07-log.md)); a verifier that is shown two bodies
   with one id takes the one whose digest the log entry carries as the
   record's, and the other proves nothing against anyone. A low `s` is not
   required, since it would not restore the property. For a fixed ballot
   statement, replacing a valid P-384 component `(r, s)` with `(r, n − s)`
   preserves its tracker. The [signed ballot vector](../../tests/SignedBallot.lean)
   checks both bodies against their own entries. Substituting one body for the
   other gives `row.body-digest`. Including both entries in either order gives
   `row.duplicate`. The current [recorder retry](../hosting.md#the-receipt-contract)
   retrieves the first receipt only for an exact saved submission.

**Which keys sign what.** Each official role holds two keys: a **row key** of
class `row`, which signs what the role signs often, and a **record key** of
class `record`, which signs the rows a record is read from for as long as it
is kept. A row of the second kind MUST be signed with record keys:

| row | signed with the record keys of |
| --- | --- |
| `lock` (the definition and the roll root), `definition-amend` | the issuer and the reviewer |
| `close-row` of voting | the witness quorum |
| `close-row` of canvass, `count-row`, `export-row` | the canvass quorum |
| `ceremony-final` | the guardian |

Every other row, every line of a checkpoint, and every answer of the intake is
signed with a row key; the intake holds a row key only. A voter's own key is
of class `row`.

SLH-DSA is not in the browsers' cryptography interface *(measured, 9 December
2026: neither Chromium 158 nor the WebKit 27.2 build of Playwright offers
it)*, so a record key is used where it can be computed natively: by the
issuer's and the reviewer's signing tools, the witness, the canvass tool and
the guardian tool, all of which run outside a browser. Signing with the three-part type takes about
0.4 seconds and verifying under a millisecond; the two-part type takes about a
millisecond to sign and half a millisecond to verify *(measured: Node 26.12,
one thread of an Apple M5 Max laptop)*. No role signs a record row in a
browser. An interface that had an official do so would need either a
JavaScript implementation of SLH-DSA with a measured signing time, or a
two-part signature there and a record-key signature of the witnesses on the
same row; neither is specified, because no role needs it.

**Why these parts.** The European catalogue of agreed mechanisms recommends
post-quantum mechanisms "in hybrid mode", in which "all combined pre or
post-quantum cryptographic mechanisms need to be broken simultaneously for the
hybrid mode to be broken" (ECCG ACM 3.0, §1.4). The German technical guideline
recommends ML-DSA in "all parameter sets according to NIST Security Strength
Categories 3 and 5", that is ML-DSA-65 and ML-DSA-87, and SLH-DSA in "all
parameter sets corresponding to NIST Security Strength Categories 3 and 5",
each in its hedged variant (BSI TR-02102-1, version 2026-01, §5.3.4); the
European catalogue agrees SLH-DSA at the same two levels (ECCG ACM 3.0,
note 53). P-384 is the curve RFC 10073 pairs with ML-DSA-65, and it is not a
256-bit curve. The small-signature parameter set of SLH-DSA is chosen because
a record row is signed a few times and verified by everyone.

## 5.3 Voter credential types

**Running test profile.** The [credential reader](../../SafeVote/Format2/Credential.lean)
checks `voter-hybrid` and `voter-hybrid-prf` keys when the election allows
them. A key alone cannot show how it was derived. The reader returns
`class.unsupported` for an allowed `webauthn-es256` credential. The
[test election](submission-wire.md#enroll-test-public-keys) uses only
`voter-hybrid` keys held by separate signing processes. Organizer passkeys
authenticate organizer accounts and never sign ballots. The [isolated ES256 ballot
preview](webauthn-ballot-preview.md) specifies assertion bytes, the trusted
RP binding and the checks required before enabling the class.

A `credential` body binds a public key of a registered type:

```
[ctype, pub, rpIdHash?]
```

Its id is its body digest, and a roll leaf or an amendment names it by that id.

The voter's side has an **exception** to §5.2: a platform credential of the
voter (WebAuthn, a phone's secure hardware) is taken as the platform provides
it. `sv2` does not specify a second key or a co-signature of its own beside a
platform credential, and does not specify a variant of any platform standard.
The bar on the voter's side is that nothing require more than a current phone
and browser can do and nothing cost the voter comfort: no extra prompt, no
second file or secret to keep, no wait the voter would notice. The numbers
are in [§6.9](06-ballot.md).

| `ctype` | what signs a ballot | where the key is | rests on |
| --- | --- | --- | --- |
| `voter-hybrid-prf` | a key of the type `mldsa65-p384` (§5.2) | **derived** at each use from the output of the WebAuthn `prf` extension of the voter's passkey, with user verification; nothing is stored | the hybrid signature, which answers both adversaries; the passkey and its provider |
| `voter-hybrid` | the same | generated on the device and held by a native key store, or in a file protected by a passphrase | the hybrid signature; the device, or the file and its passphrase |
| `webauthn-es256` | the passkey's own WebAuthn assertion, with the tracker as the challenge | in the authenticator | ECDSA on P-256 alone: the exception |

**No default.** `policy.credentialTypes` lists the types an election admits,
in the order a client prefers them: a client uses the first listed type that
the voter's device supports. A credential of a type that is not listed is
refused (`credential.type`). What each type rests on is compared in
[§13.7](13-trust.md) and, for the platform's algorithms,
[§13.8](13-trust.md#138-platform-algorithms-on-the-voters-side).

For the two hybrid types `pub` is the 2,049-byte public key of §5.2 and
`rpIdHash` is absent: the passkey, where one is used, only yields the key and
is not itself the voting key. The signature of a ballot header or of an
`affidavit-commit` is the two-part signature of §5.2 over the row's signing
input, with the row's type token as the label of its context. For a
`webauthn-*` type `pub` is the credential's public key, `rpIdHash` is the
SHA-256 of the relying-party id, declared in the credential and checked by the
verifier, and the signature is the assertion; the verifier parses the
authenticator data and the client data whose hash the authenticator signed
(WebAuthn Level 3, §6.1 and §7.2).

**Admitting a `webauthn-*` type.** The token is `webauthn-` and the
algorithm's name in the IANA registry of COSE algorithms, in lower case. An
entry is registered when the registry recommends the algorithm the identifier
denotes, a platform passkey provider issues credentials with it, and verifier
test vectors exist. No entry is registered for an RSA algorithm
([decision record](15-decisions.md#d7-no-rsa)), for RS1 or for secp256k1.

One entry meets the rule today, `webauthn-es256`: COSE identifier −7, ECDSA on
P-256 with SHA-256. The registry marks the name ES256 as deprecated in favour
of the fully specified ESP256 (−9), which it recommends, while WebAuthn Level
3 asks relying parties to request −7 and says that within WebAuthn the two
"represent the same thing"; the entry is the algorithm under the identifier
passkeys carry. Because no RSA entry exists, an authenticator that offers
only RS256 cannot be used with this type. Chromium's guidance for relying
parties notes that "`RS256` is necessary for compatibility with Microsoft
Windows platform authenticators"; a voter with such a device uses a hybrid
type.

### `voter-hybrid-prf`: a key derived from the passkey

The key of `voter-hybrid-prf` is not generated and stored. It is computed, each
time it is needed, from the passkey:

1. The client asks for an assertion with user verification required and the
   `prf` extension evaluated at the input

   ```
   "sv2/voter-key" ‖ 0x00 ‖ keySalt
   ```

   where `keySalt` is the salt of the roll head (§5.1). The extension returns
   32 bytes, `prfOut` (WebAuthn Level 3, §10.1.4).
2. `prk = HKDF-Extract(salt = keySalt, IKM = prfOut)` with HKDF-SHA-256
   (RFC 5869).
3. Each part of the hybrid key is derived from `prk` under its own label:
   `HKDF-Expand(prk, "sv2/voter-key" ‖ 0x00 ‖ type ‖ 0x00 ‖ part, L)`, where
   `type` is the signature type's token, `mldsa65-p384`, and `part` is
   `mldsa` or `ecdsa`.
   - The part `mldsa` takes L = 32 bytes as the seed ξ of
     `ML-DSA.KeyGen_internal(ξ)` (FIPS 204, Algorithm 6).
   - The part `ecdsa` takes L = 56 bytes, 8 more than the byte length of the
     order n of P-384, and the private scalar is `d = (c mod (n − 1)) + 1`
     for the output read as a big-endian integer c (the conversion of
     FIPS 186-5, Appendix A.4.1, which Appendix A.2.1 uses for key
     generation).
4. The client compares the derived public key with the credential the roll
   holds for the handle. It signs only if they are equal.

A device that has never seen this election needs nothing but the passkey: it
derives the key, computes the credential id
([§3.6](03-context-hashing.md#36-derived-identifiers-and-commitments)) and
asks the roll's host for the entry that names it. What the host returns is
checked like any other roll entry, by its inclusion proof (§5.6) and by
step 4.

The salt is per roll. A registrar that uses a fresh salt for each election
gets a fresh key for each, and a voter's entries on two rolls cannot be linked
through the key; a registrar that keeps the salt gets the same key again and
can carry an enrolment forward. That choice is the registrar's; the format
records the salt.

Two limits of this derivation are stated here and assessed in the
[decision record](15-decisions.md#d4-voter-credential). FIPS 204 and FIPS 186-5
specify key generation from an approved random bit generator; a key derived
from a `prf` output is outside those approved modes, as is any derived key.
And whether the output is the same on every device depends on the passkey
provider; step 4 turns a difference into a refusal to sign rather than into an
invalid ballot.

**Without `prf`.** A client whose browser or authenticator does not offer the
extension cannot use `voter-hybrid-prf`. The voter then has, in this order:
another of their devices that holds the passkey and offers the extension; a
`voter-hybrid` credential, whose key is generated on the device and kept in a
passphrase-protected file, enrolled at the start or put in place of the first
by a roll amendment (§5.4); and, only where `policy.credentialTypes` admits it,
a `webauthn-*` credential, which needs no extension. The second costs the voter
a file and a passphrase to keep.

### Where the browser has no ML-DSA

ML-DSA is in the cryptography interface of some browser engines and not of
others; ECDSA on P-384 is in both *(measured, 9 December 2026: Chromium 158
offers ML-DSA-44, -65 and -87 through the Web Cryptography interface; the
WebKit 27.2 build of Playwright offers none)*. Where it is missing, a client
computes the ML-DSA part of the signature in script. Three things are stated
about that:

- **It is fast enough.** One ML-DSA-65 signature in script takes 12 to 14
  milliseconds in WebKit and 29 to 46 milliseconds in Chromium on the
  reference low profile, inside the 0.1-second bound of
  [§6.9](06-ballot.md) *(measured: the same date and machine, with the
  library @noble/post-quantum 0.7.1; WebKit cannot be slowed and was measured
  at full speed)*.
- **It is not constant-time**, and this specification does not rely on its
  being so ([§6.9](06-ballot.md), limit 2).
- **The hybrid bounds the consequence.** A flaw or a leak in the script half
  leaves the P-384 half, which the browser computes itself, at full strength.
  The intake verifies both parts before it admits a ballot, so a wrong
  signature is refused when it is cast and not found later.

PENDING(voter-credential): which script implementation of ML-DSA-65 a client
pins where the browser has none, and its review; and a test, on two devices of
each passkey provider, that the `prf` output is the same on both, which the
comparison of step 4 relies on to be a convenience and not an obstacle. The
types, the derivation and the admission rule above are fixed.

**A public term.** With a `webauthn-*` type the ballot's signature is a
passkey signature. The [glossary](../glossary.md) says "A passkey is never the
voting key", which holds for the two hybrid types and not for this one; the
wording of that public term is outside this specification
([chapter 15](15-decisions.md#outside-this-specification)).

## 5.4 Roll amendments

After lock, a credential is replaced by a signed amendment row in the log:

```
roll-amend = [handle, oldCredentialId, newCredentialId, effect, reason, signatures]
```

signed by the issuer and the reviewer, both. The new credential is a body at
`blob/<newCredentialId>` and its type MUST be in `policy.credentialTypes`.

**The current credential.** At a position in the log, the current credential of
a handle is the `credentialId` of its roll leaf if no amendment for the handle
precedes that position, and otherwise the `newCredentialId` of the last
amendment for the handle that precedes it. An amendment's `oldCredentialId`
MUST equal the handle's current credential at the amendment's own position.
The verifier checks, for every ballot, that the header's `credentialId` is the
current credential of its handle at the ballot's position and that its
`styleId` is the style of the handle's roll leaf ([§6.1](06-ballot.md)).

`effect` is `void-earlier` (every ballot of the handle logged before the
amendment is void) or `keep-earlier`. `reason` is one of `lost`, `stolen`,
`device-change`, `reissue`, `other`. Amendments make a lost or stolen key
recoverable after lock and are what make a device-bound or passkey-held key
practical. `counted_iff_last` is restated per handle and amendment order
([chapter 8](08-lifecycle.md)).

## 5.5 Affidavit and identity evidence

The voter's oath is an `affidavit-commit` row `[handle, tracker, commitment,
time, signature]`, signed by the voter's credential, where `commitment` is the
salted commitment of
[§3.6](03-context-hashing.md#36-derived-identifiers-and-commitments) to the
identity evidence

```
identity-evidence = [method, issuer, evidenceDigest, time]
```

with `method` one of `mdl`, `login.gov-ial2`, `eudi-pid`, `in-person`,
`signature-image`, `id-number`, and `evidenceDigest` the SHA-256 of the
evidence as the office holds it. The evidence, the array above and the salt
stay in a **private eligibility file** held by the election office, never in
the public log. Knowledge-based verification is not used. The eligibility check
is a separate service whose public output is only "this handle is eligible",
which keeps identifying data out of the voting system (VVSG 10.1-A) and
erasable under data-protection law.

### Checking a witnessed affidavit

Run `safevote verify-affidavit test DEFINITION_PIN ELECTION_CODE` on a pre-close witnessed prefix ending at the affidavit entry. Standard input has three length-prefixed byte strings in order. Each length is an unsigned four-byte big-endian integer.

1. The SVA1 admission history through the affidavit, including its witnessed checkpoint.
2. The canonical public affidavit body.
3. The credential body for the voter who signed the affidavit.

The [Lean checker](../../SafeVote/Format2/Affidavit.lean) locates the entry at the end of the verified prefix and matches its type, version, skippable flag, body digest, row ID and public fields. It locates the admitted ballot by tracker, matches its handle, and checks the enrolled hybrid key against the authenticated election policy. The signature covers the election code, row type and version, handle, tracker, commitment and time.

Success returns the tracker, commitment and signed time. The office keeps the salt and private evidence and decides whether they establish eligibility. A changed commitment or time signed under the old statement, a signature from another voter and a ballot-header signature all yield `row.signature`. An unattached tracker gives `log.inclusion`. Ordinary admission and tally commands can skip this optional row. [Signed cases](../../tests/test_affidavit_commit.ts)

For this checker the credential on the referenced ballot and the credential at the affidavit's position must agree. If a reissue changed the key between them, the command returns `class.unsupported`. This draft leaves the authorization of a cross-key affidavit open.

## 5.6 Eligibility anyone can check

- A voter gets a Merkle inclusion proof for their own roll leaf.
- Anyone compares the per-unit counts of the roll head with published
  registration statistics (§5.1).
- Anyone can list, from the record, the handles with a counted return, and
  the canvass may publish that list as a signed export (`participation`,
  [§10.4](10-tally.md)). A person who did not vote remotely can so confirm
  that nothing counted for them, and participation can be passed to the
  voter-history system to catch a second vote in another channel. Because
  every ballot carries a signature under a listed credential, the intake
  alone cannot add ballots.
