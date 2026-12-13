# 15. Decision record

Each decision: the options, the evidence with source marks (README §How to
read), and the choice. Short and factual. What only evidence not yet in hand
can settle is in the pending clauses and the open review points of the
[README](README.md); what lies outside this specification is listed at the
end.

<a id="d1-no-fixed-sizes"></a>

## D1. No fixed group sizes; curve size open

**Options.** Assume 256-bit curves and 32-byte scalars or make all group
sizes suite parameters.

**Evidence.** The threat model of [chapter 13](13-trust.md) names classical
erosion of RSA-2048 and of 256-bit curves, and discrete logarithm and factoring
becoming easy at every size. On the public discussion of elliptic-curve margins
in December 2026:
- ePrint 2026/3187, "A Subexponential Time Algorithm for Elliptic Curve Discrete
  Logarithm" (received 2026-12-03): an asymptotic classical algorithm; its own
  abstract places the crossover with existing methods "far beyond the group
  sizes of deployed curves such as NIST P-256, NIST P-521, and Ed25519". No
  concrete break.
- The joint statement of the Office of the National Cyber Director, the NSA
  and CISA of 2 December 2026: companies "have disclosed discoveries that
  impact the security of some cryptography currently in use"; the agencies'
  "current assessment, in consultation with these technology companies, is
  that recent SI advances do not present an immediate and widespread threat to
  that cryptography". It names no algorithm.
- Claims of a practical break of a deployed curve, and cost figures for one,
  circulate without a public method or a recovered key *(rumour)*.

**Choice.** No group-dependent width is a constant of the format; order size,
element and scalar widths, the suite hash, hash-to-scalar and hash-to-group all
belong to the suite ([§1.3](01-notation-suites.md)). The response does not depend on any
rumour being true. The second suite is on P-384 and no suite is on a 256-bit
curve (D6). The width of a structural digest is a different matter and is
fixed (D19).

<a id="d2-arrays-not-maps"></a>

## D2. Arrays, not maps

**Options.** CBOR maps with named keys; or positional arrays.

**Evidence.** RFC 8949: a map with duplicate keys "is not valid, and thus …
causes indeterminate decoding" (§3.1); a protocol "MUST define what to do when a
receiving application sees multiple identical keys" and "MUST NOT specify that
changing the key/value pair order in a map changes the semantics" (§5.6). The
codec work proves a round-trip and a uniqueness theorem; arrays have no
key-ordering or duplicate-key case.

**Choice.** Arrays only; four CBOR major types (uint, bstr, tstr, array);
booleans as uint 0/1; optionals as a 0-or-1 array; enums as ASCII tokens. Negative
integers, maps, null, simple-value booleans, floats and tags are not needed and
none is used. If a lattice ciphertext or signature encoding turns out to need a
map or a negative integer, the subset is widened here by evidence, and the
encoding is not worked around.

<a id="d3-text-normalisation"></a>

## D3. Text normalisation

**Options.** The verifier normalises to NFC (needs Unicode tables); or producers
normalise and the verifier checks bytes only.

**Evidence.** The canonical encodings differ on this. RFC 8785 leaves strings
alone: "JCS-compliant string processing does not take this into consideration.
That is, all components involved in a scheme depending on JCS MUST preserve
Unicode string data "as is"" (§3.1). The dCBOR draft requires NFC of both
sides: encoders "MUST only emit text strings that are in NFC" and decoders
"MUST reject any encoded text strings that are not in NFC"
(draft-mcnally-deterministic-cbor-18, §2.7). Every binding of `sv2` is over
bytes, and the Lean verifier has no Unicode tables.

**Choice.** A producer rule: text MUST be NFC; the verifier checks well-formed
UTF-8, forbidden control characters and length only; tokens are ASCII compared
bytewise; opened write-in text is counted by byte equality, and any merging of
names is the canvass's adjudication.

<a id="d4-voter-credential"></a>

## D4. The voter's key

Two questions: which key signs the ballot, and where that key lives.

**Which key signs.** (a) A voting key of our own type, reached through the
passkey's `prf` extension; (b) the passkey's own WebAuthn signature over the
ballot. The threat model asks for a defence against both adversaries. On the
voter's device the format does not go beyond what a current phone and browser
can do and does not lower the voter's comfort; it consumes the passkey
standards as their designers upgrade them and defines no second standard
beside them. Shape (b) rests today on ES256 (P-256) alone and makes the
verifier parse a WebAuthn assertion: the authenticator data and the JSON
`clientDataJSON` whose hash is signed (WebAuthn Level 3, §6.1 and §7.2). Shape
(a)'s vote signature is the hybrid of [§5.2](05-roll-credentials.md),
answering both adversaries, with nothing more for the voter to do. **Choice:**
both are registered, (a) as `voter-hybrid-prf` and `voter-hybrid`, (b) as
`webauthn-<name>` under the platform-credential exception, assessed in
[§13.8](13-trust.md#138-platform-algorithms-on-the-voters-side). Which of
them an election admits, and in which order, is declared in
`policy.credentialTypes`; the format sets no default.

**Where the key lives.** (1) Generate the key, wrap it under a key derived
from the `prf` output and keep the wrapped copy in the browser's storage.
(2) Derive the key
itself from the `prf` output, so that nothing is stored.

*Is the `prf` output the same wherever the passkey is?*
- The standard ties the function to the credential. The extension's functions
  "map from BufferSources of any length to 32-byte BufferSources"; an
  authenticator is to "Associate PRF with the current credential for the
  lifetime of the credential", and over CTAP's `hmac-secret` "that PRF MUST be
  the one used for when user verification is performed" (WebAuthn Level 3,
  W3C Recommendation of 25 August 2026, §10.1.4).
- The seed travels with a passkey that is moved between providers. FIDO
  Credential Exchange Format (Proposed Standard, 9 March 2026), §3.3.12.3: "it
  is of utmost importance that the operation generating the symmetric key MUST
  provide the same output regardless of the provider generating the secret",
  and "the importing provider MUST store and use these credential as-is during
  the HMAC operation. There MUST NOT be any additional derivation or domain
  separators."
- Google's password manager syncs it. The synced passkey entity of Chromium
  holds, beside the private key, a field described as "The secret for
  implementing the hmac-secret extension"
  (`components/sync/protocol/webauthn_credential_specifics.proto`).
- Apple's platform supports the extension: "WebKit for Safari 18.0 adds
  support for the WebAuthn prf extension" (WebKit blog, 16 September 2024),
  and "As of macOS 15 and iOS 18, iCloud Keychain supports the PRF extension"
  (Chromium commit 7fe5155 of 21 September 2024). No Apple document that we
  found states that the output is the same on every device of an iCloud
  Keychain. An Apple engineer's answers in Apple Developer Forums thread
  764730 say that it should be, and that a difference seen when a phone signs
  for another computer over the cross-device transport was a defect corrected
  in iOS 18.4 and macOS 15.4; a later user report of the same difference in
  that thread is unanswered *(rumour)*.

So the output is the same by specification, by the exchange format and in
Chromium's implementation; for Apple's it is so by the vendor's statement in a
forum, with one transport path that has been defective. The derivation
therefore ends with a comparison against the roll before anything is signed
([§5.3](05-roll-credentials.md)).

*What each choice means.*

| | wrapped copy in browser storage | derived from the `prf` output |
| --- | --- | --- |
| a second device of the voter | cannot vote without the file being carried over | votes: the key exists wherever the passkey does |
| loss | the copy is lost with the browser's storage, and WebKit deletes "all of a website's script-writable storage after seven days of Safari use without user interaction on the site" (WebKit blog, 24 March 2020), while enrolment precedes voting by weeks | the key is lost only with the passkey |
| theft | needs the passkey and the device's copy | needs the passkey: whoever controls the synced passkey has the key |
| recovery | a roll amendment ([§5.4](05-roll-credentials.md)), needed whenever storage is cleared | a roll amendment, needed only when the passkey is lost |
| the page holding the key | in memory while signing; a wrapped copy at rest | in memory while signing; nothing at rest |

The stored copy adds one thing: a thief of the passkey account alone, without
the voter's device, cannot sign. It pays for that with the loss of the key on
every second device and after every storage clearance, each of which sends
the voter to the office for an amendment — a loss of comfort the bar on the
voter's side does not allow — and it keeps a file the voter does not know
exists.

*Standing of a derived key.* RFC 10073 allows it for a composite: "a
deterministic key generation of one or both component keys from a seed", in
which "the input seed is cryptographically expanded to produce seeds for both
components", with the analysis left outside that document (§3.1.1). FIPS 204
requires that the seed "shall be a fresh (i.e., not previously used) random
value generated using an approved RBG" (§3.6.1), and FIPS 186-5 generates an
ECDSA key from random bits (Appendix A.2.1). A derived key is therefore
outside the approved key-generation modes of both, and
[§5.3](05-roll-credentials.md) says so.

**Choice.** Derive (2). The credential type `voter-hybrid-prf` computes its
key from the `prf` output and stores nothing. A browser or authenticator
without the extension leaves the voter, in this order, another device that
has it, a `voter-hybrid` credential in a passphrase-protected file, and,
where the policy admits it, a `webauthn-*` credential. Both hybrid types sign
with `mldsa65-p384`; where a browser has no ML-DSA the client computes that
part in script, with the exposure stated in
[§5.3](05-roll-credentials.md). What stays open is
PENDING(voter-credential): the pinned script implementation and its review,
and a test on devices that the `prf` output is the same on each.

## D5. Encoding

Deterministic CBOR. There is no compatibility to keep. Recorded as
the four-type subset of §2.1. The rejected alternative is a strict JSON subset
under RFC 8785 (JCS): it keeps text tooling but is larger, limits numbers to
IEEE-754 doubles, and has a harder uniqueness proof.

<a id="d6-curve-suite"></a>

## D6. The second suite is P-384

**Options.** No curve suite; or a suite on P-256, ristretto255, P-384, P-521
or a 448-bit group.

**Evidence.** The threat model excludes a 256-bit curve (D1). P-256, P-384
and P-521 are specified by NIST with security strengths of 128, 192 and 256
bits (SP 800-186) and are agreed mechanisms of the European catalogue (ECCG
Agreed Cryptographic Mechanisms 3.0). P-384 is the curve this specification's
signature and transport types already use ([§5.2](05-roll-credentials.md),
[§9.3](09-guardians.md)), and it is in the cryptography interface of both
browser engines. Measured on the reference low profile
([§6.9](06-ballot.md)): P-384 seals and checks the typical reference ballot
in 2.5 to 3.9 seconds and the longest in 10 to 15; P-521 needs 4.5 to 5.5 and
16 to 19, and at a fourfold slowdown still 11 to 14 for the longest; a
448-bit group costs 1.1 to 1.5 times P-384 and is in neither engine's
interface; the integer suite needs 14 seconds or more for the typical ballot.
A column under `dl` is 290 bytes on P-384 and 1,152 on the integer suite. A
curve does not make every verifier faster. In a browser P-384 verifies a
column in about a tenth of the integer suite's time (4.0 to 4.8 against 30 to
46 milliseconds); in the Lean verifier it takes about 1.5 times as long (15.1
against 10.1 milliseconds) *(measured: 9 December 2026, Apple M5 Max laptop;
Chromium 158, WebKit 27.2 and Lean 4.36, one thread; the Lean figures are
composed from timed single operations)*.

**Choice.** Keep the integer 4096-bit group as the reference suite
`sv2-int4096-sha256`. It supports the full rehearsal and costs less to
verify in the Lean measurements above. The [separate proof package](../../proofs/p384/README.md)
also establishes the P-384 group laws. Add one curve suite, `sv2-p384-sha512`, for voters' devices
and long ballots ([§1.4](01-notation-suites.md)). Its hash is SHA-512, which
gives the order size plus 128 bits before reduction, and its hash-to-group is
the P-384 suite of RFC 9380. P-521 is reserved and not offered, because it
does not meet the bound on the voter's wait; it is where the format goes if a
published result puts P-384 below the strength needed. The domain separation
tag of the hash-to-group and the embedding of write-in text are
PENDING(curve-suite).

<a id="d7-no-rsa"></a>

## D7. No RSA

**Options.** Keep an RSA type for compatibility; or drop RSA entirely.

**Evidence.** There is no compatibility to keep. The European catalogue: "RSA
with a modulus greater than 1900 bits but less than 3000 bits is not agreed"
(ECCG, deprecated mechanisms 1.0, citing ACM 3.0 note 31). NIST "will instead
deprecate all quantum-vulnerable digital signature algorithms after 2030 and
disallow their use under NIST standards and guidelines after 2035" (IR 8547).
The threat model names RSA-2048 as first to fall.

**Choice.** No RSA signature or transport type in `sv2`. Every role this
specification controls signs with a hybrid. The retired protocol used
RSA-PSS-2048 for signatures and RSA-OAEP for share transport.

<a id="d8-signatures"></a>

## D8. Signature registry

**Options.** A single post-quantum signature; a hybrid defined here; or a
hybrid a standard defines.

**Evidence.** The European catalogue recommends post-quantum mechanisms "in
hybrid mode", such that "all combined pre or post-quantum cryptographic
mechanisms need to be broken simultaneously for the hybrid mode to be broken",
and for signatures a hybrid whose "verification function" accepts "if and only
if all signatures are correct" (ECCG ACM 3.0, §1.4 and note 52). The German
guideline recommends ML-DSA and SLH-DSA only in security categories 3 and 5
(BSI TR-02102-1, version 2026-01, §5.3.4), and the European catalogue agrees
SLH-DSA at the same levels (ECCG ACM 3.0, note 53). RFC 10073 (November 2026)
defines composite signatures of ML-DSA with a traditional algorithm, among
them ML-DSA-65 with ECDSA on P-384, and states their limits: no strong
unforgeability, and no reuse of component keys (§9.2.2, §9.3). It defines
no composite of three. SLH-DSA is in neither browser engine's cryptography
interface *(measured: Chromium 158 and the WebKit 27.2 build of Playwright)*;
Node 26 signs with SLH-DSA-SHA2-192s in about 0.4 seconds and verifies in 0.3
milliseconds *(measured: Node 26.12, one thread of an Apple M5 Max laptop)*.

**Choice.** Two types ([§5.2](05-roll-credentials.md)). `mldsa65-p384` is the
RFC's composite, used for every row an official role signs often, every line
of a checkpoint and the voter's own key. `mldsa65-p384-slh192s` adds
SLH-DSA-SHA2-192s over the same bytes and is required on the rows a record is
read from for as long as it is kept: the lock, a definition amendment, the two
closes, the counts, the exports and each guardian's final ceremony row. The
construction follows the RFC exactly; the only difference is in the bytes,
where the ECDSA part is the fixed-width `r ‖ s`, so that no verifier needs an
ASN.1 parser. Every official role holds one key of each class, because a
component key is never used in two types. The record keys sign outside a
browser, where SLH-DSA is native; no role signs a record row in a browser.
A signature is made over the row's signing input and not over its 32-byte id,
so that it does not rest on the collision resistance of SHA-256: the
composite hashes the statement with SHA-512, whose collision search NIST
places in category 5 against category 2 for SHA-256 (IR 8547, table 8).

<a id="d9-ciphertext-type"></a>

## D9. Ciphertext type

One ciphertext type per contest, named once in the contest and never on a
ballot, a part or a column ([§4.2](04-definition-policy.md),
[§6.3](06-ballot.md)). Reasons: a contest is what is tallied — the sum path
multiplies the columns of one contest and the open path shuffles the rows of
one mix unit — so everything that is combined has one type, and contests of
one mix group share it; a name on each column admits records that must then be
refused; a name for the whole election would move every contest to a new type
at once, where a type with larger ballots or another basis is first wanted for
one contest; and the type decides what secrecy and soundness rest on, which
belongs in what the issuer and the reviewer sign. A ciphertext is a list of
byte strings that the type's rule checks, so that a type whose parts are not
group elements needs no change of the format, and the byte limit of a body
that holds ciphertexts is a value of the type's registry entry
([§2.6](02-encoding.md)). One type is registered, `dl`. Two identifiers are
reserved without a rule, `commit` and `dl-lattice`, for a type that keeps the
vote secret after a break of the group: PENDING(forward-secret-ballot).
Evidence: data that needs long-term confidentiality is "at risk because of
the "harvest now, decrypt later" threat" (NIST IR 8547); commitment-consistent
encryption gives "universally verifiable voting schemes with a perfectly
private audit trail (PPAT) and practical complexity" (Cuvelier, Pereira and
Peters, ePrint 2013/216, abstract).

<a id="d10-witness-lines"></a>

## D10. Witness format and signature types

**Options.** The two cosignature algorithms the C2SP documents define,
ML-DSA-44 and Ed25519, one line of each per witness; or a line of the
project's own two-part type under the identifier the `signed-note` document
reserves for unassigned types.

**Evidence.** `tlog-cosignature` defines exactly those two algorithms and says
"ML-DSA-44 SHOULD be used for new deployments". `signed-note` reserves `0xff`
"for signature types without an identifier byte assigned by this
specification" and requires that "Verifiers MUST ignore signatures from
unknown keys". `tlog-checkpoint` says "applications MAY use any note signature
algorithm based on the ecosystem they operate in". None of the three forbids a
line of another type beside the assigned ones. ML-DSA-44 is claimed in
security category 2 (FIPS 204), below the categories 3 and 5 the German
guideline recommends, and Ed25519 is a 255-bit curve.

**Choice.** The line that counts toward the witness quorum, and the log's own
line, are of the type `mldsa65-p384`, carried under `0xff` with the label
`sv2/subtree/v1/mldsa65-p384` and signed over the C2SP `CosignedSubtree`
structure ([§7.4](07-log.md)). The C2SP formats for notes, checkpoints, tiles
and the cosigned message are kept; only the algorithm of the counted line is
the project's. Lines of the assigned types may stand beside it for outside
witnesses and standard tools, and an `sv2` verifier ignores them as lines of
unknown keys. The cost is recorded: a standard witness cannot produce the line
that counts.

## D11. Guardian thresholds

`2 ≤ k ≤ n`, declared per election; the format sets no default. An
affiliation rule: no one affiliation holds k or more shares. Evidence: the
French data-protection authority's objective for remote voting — "Générer a minima trois clés et
exiger que deux de ces clés a minima soient indispensables afin de permettre
le dépouillement" (CNIL, délibération n° 2019-053, objectif de sécurité
n° 1-08); the Swiss ordinance, under which "one of four control components per
group" may be trusted (OEV, Annex, 2.9.1.2); the vote of 8 March 2026, at
which the electronic ballot box of the canton of Basel-Stadt "nicht
entschlüsselt werden konnte" (Federal Chancellery, media release), which
argues for a threshold below n; ElectionGuard's parameters.

<a id="d12-paper"></a>

## D12. Paper records in the United States: the open path

The tally path is declared per contest and the format sets no default. For a
jurisdiction that needs a paper record of each ballot the arrangement is the
open path with a verifiable shuffle, paper remake by the county's duplication
board, signed cast vote records, and the sum cross-check for every open-path
contest. Evidence: "The voting system shall produce a permanent paper record
with a manual audit capacity for such system" (52 U.S.C. 21081(a)(2)(B)(i));
the joint federal guidance ("printed or remade as a paper record"); Colorado
Rule 16.2.6 duplication; draft VVSG 2.1's paper record in E2E verification;
NIST 2026 expert interviews; VoteSecure's print-to-ballot-blank plan.

<a id="d13-replacement"></a>

## D13. Replacement rules

Support both office-mediated `reissue` (void and reissue, as with a mail ballot)
and self-service `last-counts`, chosen per jurisdiction, and `none`;
`precedence` a required declared field with no engine default; hidden
replacement reserved via the encrypted voter tag. There is no `first-counts`:
the intake refuses, with a signed refusal, a ballot the policy does not admit,
and logs nothing, so that no ciphertext tied to a handle sits in the public
record without purpose ([§8.4](08-lifecycle.md)). Evidence: VoteAgain (revoting
protects only if replacement is hidden); the
[private-replacement note](../private-replacement.md); CoE standard 25; the
Swiss rule "Only one vote can be cast with the authentication credentials
assigned to a voter" (OEV, Annex, 2.12.1), which is `none`.

<a id="d14-core-class"></a>

## D14. Scope of the core conformance class

Core conformance class: plurality and n-of-m candidate contests, measures and
retention; write-in modes `registered` and `open`; sum path and open path with
the cross-check. Ranked contests specified ([chapter 6](06-ballot.md)) but
outside the core class; list systems reserved. Evidence: the master plan's
design cases (Kanawha County WV; Spain lists and Ireland STV as research cases);
VVSG 1.1.8.

<a id="d15-public-record"></a>

## D15. What is published, and to whom

**Options.** Serve ballot bodies only to verifiers an authority admits, with
their signed statements in the public log; serve them to anyone during the
canvass and withdraw them afterwards; or serve every body a verifier needs to
anyone.

**Evidence.** A check that only admitted parties can run is not a check by
the public: the public then holds a statement, not a proof. A body that is
served once can be copied, so withdrawing it later protects nothing that was
in it. The retention rules of the law concern what an office keeps: twenty-two
months for the records of a federal election in the United States
(52 U.S.C. 20701), and the destruction of confidential data after validation
in Switzerland (OEV, Annex, 12.8).

**Choice.** Every step is checkable by anyone from the public record. Every
tile, entry and body a verification step reads is served to anyone until
`publicUntil` at least, and no definition can restrict it
([§7.7](07-log.md)). The format has no verifiers-only class of data and no
attestation row. It claims no secrecy from removal: `retention` is two dates
for serving and for the office's archive, and the bodies of a record are not
pruned from under its log. The price is stated and not hidden: under the
ciphertext type `dl` a published ballot can be opened by whoever kept a copy,
after a later break of the group
([§13.4](13-trust.md#134-what-a-published-ballot-discloses)). Closing that is
the work of a ballot type that is publicly verifiable and keeps its secret,
PENDING(forward-secret-ballot), and not of withholding the record. Never
public is the eligibility file, which holds the names.

<a id="d16-share-transport"></a>

## D16. Share transport

**Options.** A transport per suite, built in the suite group; or one transport
for every suite, with a hybrid KEM.

**Evidence.** A transport in the suite group rests on discrete logarithms
alone. HPKE is specified in RFC 9180, and draft-ietf-hpke-pq-05 defines for it
the hybrid KEM MLKEM1024-P384 with a test vector (A.6); the IANA registry
already lists its identifier `0x0051` with a reference to the draft's
version 04. A wrapped share that is published can be recorded by anyone and
attacked at leisure; one that stays with the recipient and the archive cannot.

**Choice.** One transport, `hpke-mlkem1024-p384`, pinned to version 05 of the
draft and its vector; base mode, no pre-shared key
([§9.3](09-guardians.md)). The public `ceremony-share` row carries the digest
of the wrapped share and the sender's signature, and the wrapped share goes to
the recipient and the ceremony archive. The transport does not give the votes
long-term secrecy: under the type `dl` the decryption key follows from the
public joint key. It ensures that the transport is never the weakest point.
PENDING(share-transport) until the draft is an RFC and a vector agrees.

<a id="d17-cast-as-intended"></a>

## D17. Cast-as-intended methods

Two methods are registered: the committed draft check, and the second-device
check, which uses the witnessed log. Which of them an election offers is
declared in `policy.castAsIntended`. A post-cast check of the cast ballot
with its seed is **not** offered (it would let a voter prove selections;
VVSG 9.1.6-E item 2, CoE standard 23) until hidden replacement exists. `mailed-codes` and
`second-device-deniable` reserved as ids. Evidence: VVSG 9.1.6-C/-D; Estonia
lets a voter check an i-vote on a separate smart device, a limited number of
times within a limited time after casting (valimised.ee, "Checking of an
i-vote"); OEV Art. 5(2)(a); the second-device approach "has been used in
real-life elections, for instance in Estonia", and a variant of it "does not
increase the risk of vote-selling when compared to the underlying voting
protocol" (Müller and Truderung, arXiv 2304.09456, abstract).

## D18. Mathlib

The abstract-suite and random-oracle proofs may use Mathlib in a side package;
the verifier binary keeps zero dependencies. (No format effect.)

<a id="d19-one-hash"></a>

## D19. One hash for structure, the suite's hash for challenges

**Options.** Every digest follows the suite's hash; every digest and every
challenge is SHA-256; or structural digests are SHA-256 and challenges, nonces,
scalars and generators come from a hash the suite names.

**Evidence.** The log formats the specification consumes fix the structural
hash: RFC 6962 hashes leaves and nodes with SHA-256, and a C2SP checkpoint
carries that root. A suite-dependent structural hash would leave the log on
SHA-256 and give a verifier a second function for everything else. NIST places
a collision search on SHA-256 in security category 2 and a preimage search in
category 5 (IR 8547, tables 1 and 8). The European catalogue keeps SHA-256
agreed and recommends 384-bit outputs "in contexts where quantum security is
sought" (ECCG ACM 3.0, note 4). A structural digest has to resist collisions
only against a party who prepares both contents before either is fixed: the
log operator together with a voter, the author of a definition, a voter with
two headers. Everyone else needs a second preimage, and a collision method
found after a record is closed does not help to rewrite it. A challenge is
different. It has to be close to uniform on the scalars, which takes an output
of the order size plus 128 bits before reduction, and its soundness should not
pass through a 32-byte digest of the statement.

**Choice.** SHA-256, 32 bytes, for every structural digest. The suite's hash
derives challenges, nonces, scalars and generators and nothing else; its output
before reduction is at least `orderBits + 128` bits, with one stated exception
for an order just below a power of two, which the reference suite uses with
SHA-256 at a bias below 2^-248; the statement is always a field of the
challenge itself ([§1.5](01-notation-suites.md),
[§3.1](03-context-hashing.md#31-the-hash-function)). The closes and the count
rows carry further fingerprints of the record, the first registered being
SHAKE256 with 48 bytes ([§8.1](08-lifecycle.md)). Two hashes inside every
challenge are not used: what a challenge needs is a search problem at the size
of the challenge space, which a second function does not enlarge.

<a id="d20-row-identity"></a>

## D20. A row is its statement

**Options.** Identify a row by the digest of its body, signatures included; or
by a digest of what it states.

**Evidence.** A body digest that covers signature bytes gives one statement as
many identities as it has valid signatures, and a retry rule or a reference
built on it can be made to disagree with itself. Every signed row is a log
entry, and the entry's body digest fixes the bytes the witnesses saw.

**Choice.** `id = H("id", context, type, version, statement)`; signatures are
made over the bytes the id is the digest of and are not in it; references
between rows are ids; the log holds one entry per id; the tracker is the id of
the ballot header ([§2.4](02-encoding.md)). This is also what the signature
types require: a composite signature can be altered into another valid one, so
nothing may be identified by signature bytes ([§5.2](05-roll-credentials.md)).

<a id="d21-roll-tree"></a>

## D21. The roll is one tree

**Options.** One tree per unit under a tree of units; or one RFC 6962 tree with
the leaves ordered by unit and then by handle, and the unit ranges in the
head.

**Choice.** One tree. It keeps one Merkle construction for the roll and the
log; a unit's count is read from the head, which the election code fixes, and
is proven by the unit's leaves and the hashes along the two borders of its
range ([§5.1](05-roll-credentials.md)). The roll is served as tiles but is not
a log: nothing is appended to it and its head is fixed by the election code.

<a id="d22-contest-validity"></a>

## D22. Contest validity follows the ballots that exist

**Evidence.** Limited voting has fewer votes than seats (Constitution of
Pennsylvania, Art. IX, §4; VVSG 2.0, 1.1.4-J). Cumulative voting gives several
votes to one option (VVSG 2.0, 1.1.8-I). An N-of-M contest can have more votes
than options: "If N is larger than M, all choices listed will be selected"
(VVSG 2.0, 1.1.4-J, discussion).

**Choice.** A definition relates `votesAllowed` neither to `numberElected` nor
to the number of options ([§4.6](04-definition-policy.md)). Every column
carries one range proof for its bound, and a contest carries a limit proof
exactly when its columns could hold more than `votesAllowed`
([§6.4](06-ballot.md), [§6.5](06-ballot.md)).

<a id="d23-mix-units"></a>

## D23. Units of the open path

**Options.** Shuffle each contest alone; shuffle whole ballots; or let the
definition group contests.

**Choice.** The definition names a mix group per open-path contest; a unit is a
group and the list of its contests that a style holds, so every row of a unit
has one layout. Whole ballots for paper are one group; independent contests
are a group each. A unit below `policy.minimumGroupSize` is joined with others
of its group and padded with fixed encryptions of zero, at the price that such
rows cannot be remade as paper of one style ([§10.2](10-tally.md)). At least k
guardians mix, so that fewer than k colluding guardians do not know the
permutation — the same bound as for decryption.

<a id="d24-definition-changes"></a>

## D24. A definition changes by a new version or a signed amendment

**Options.** After the lock: no change at all, so that any correction is a new
election; a change that gives the record a new election code; or a signed row
in the log under the code the record already has.

**Evidence.** Changes after ballots are available are provided for in law.
Where a court extends voting, the ballots cast under the order are "separated
and held apart from other provisional ballots cast by those not affected by
the order" (52 U.S.C. 21082(c)), so a record must be able to say which ballots
followed a change. The election code is what a voter is given to recognise the
election, and it reaches voters ahead of voting, with the voting papers or the
invitation; the Swiss ordinance describes the same route for its verification
reference, "data sent with the voting papers to enable voters to check whether
their vote has been cast correctly" (OEV, Annex, 1.3). A code that changed
during voting would have to travel that route again to every voter. The
ceremony and every ballot proof are bound to the definition's digest through
the context chain.

**Choice.** Before the lock a definition is replaced by a new version that
names the digest of the one it replaces, and the lock signs one exact digest;
the history is kept by the office and is checkable against that chain
([§4.8](04-definition-policy.md)). After the lock a change is a critical
`definition-amend` row signed by the issuer and the reviewer. The election
code stays; the amendment is authenticated by the keys the code fixes and by
the cosigned log. A ballot names the state it was made under, validity follows
that state and counting follows the last one, and a contest whose tally shape
changes has its earlier parts voided, because parts of different shapes cannot
be added or shuffled together ([§4.9](04-definition-policy.md)). The keys, the
suite, the units and the style ids never change after the lock. Which other
field may change at which stage is PENDING(amendable-fields).

<a id="d25-presets"></a>

## D25. Policy presets are bodies named by digest

**Options.** Remove the preset; or let a definition name one by digest and
have the verifier compare.

**Choice.** Keep it, by digest. Election rules are made by a state and applied
by its counties, so the same policy is reviewed many times unless it can be
named. A verifier requires every policy field the preset does not leave open
to equal the preset's ([§4.11](04-definition-policy.md)), which turns "this
election follows the state's rules" from a claim into a check. A preset is a
published bundle an authority may adopt. It is never a default: a definition
that names none states every rule itself.

<a id="d26-declared-choices"></a>

## D26. The format registers; the authority chooses

**Options.** Fix one value for every rule; let implementations choose and
document what they chose; or register the reasonable alternatives and have
each election declare the one it uses.

**Evidence.** The rules differ between jurisdictions in law: whether a voter
may replace a ballot (the Swiss ordinance allows one vote per credential,
OEV, Annex, 2.12.1), whether a paper record of each ballot is required
(52 U.S.C. 21081(a)(2)(B)(i)), how long records are kept
(52 U.S.C. 20701). A rule that an implementation picks without saying so
cannot be compared, contested or checked.

**Choice.** A real trade-off is a declared field with registered values. There
is no default in the format or in an implementation, a verifier refuses a
record that departs from what was declared wherever the record can show it,
and each value states its rule and what every property rests on under it
([§4.12](04-definition-policy.md), [§13.7](13-trust.md)). The rules of an
election are a fixed list derived from its definition, shown by every
interface and printed by every verifier ([§4.13](04-definition-policy.md)). A
value is registered only if every step stays checkable by anyone, it has a
stated claim for each property, it has steps, codes and vectors, and it is
distinguishable in the record ([§4.14](04-definition-policy.md)); what no
definition can switch off is listed ([§4.15](04-definition-policy.md)).

<a id="d27-shuffle-type"></a>

## D27. The first shuffle type

**Options.** The proof of shuffle of Terelius and Wikström; the argument of
Bayer and Groth; or a proof whose soundness needs only the hash.

**Evidence.** Both compact proofs are arguments whose soundness rests on the
binding of commitments under the discrete-log assumption, in their authors'
words ([§13.5](13-trust.md#135-what-a-proof-of-shuffle-rests-on)). The proof
of Terelius and Wikström has been written down as pseudo-code for
implementers, by authors who "focus on the shuffle proof proposed by
Wikström and Terelius" (Haenni, Locher, Koenig and Dubuis, "Pseudo-Code
Algorithms for Verifiable Re-Encryption Mix-Nets"), and the repository's
shuffle (`engine/shuffle.ts`) follows that form, with tests that forge an
accepted proof where the logarithms are known. A
proof that needs only the hash is larger and slower by a large multiple
*(estimate)* and has no agreed text. The cross-check of [§10.3](10-tally.md) keeps per-option
totals on the hash alone under any shuffle type, and does not show that marks
stayed on their own ballots.

**Choice.** The shuffle type is declared per contest
([§4.2](04-definition-policy.md)). The first registered type is `tw-rows`,
the proof of Terelius and Wikström widened to rows of ciphertexts under one
permutation; `hash-only` is reserved and not specified
([§10.2](10-tally.md)). The [integer transcript](shuffle-transcript.md) specifies the bounded developer preview.

<a id="outside-this-specification"></a>

## Outside this specification

- **The glossary line "A passkey is never the voting key."** A `webauthn-*`
  credential type makes a passkey the voting key, which contradicts that
  public term; with the two hybrid types the line holds, because the voting
  key is derived from a secret the passkey guards and is not the passkey's
  own key. Changing a public term is a matter of the project's public copy.
- **Outside examination and licensing.** Commissioning an independent
  examination and a second verifier, and the statements on intellectual
  property that a certification asks for, involve money and outside parties.
- **Publishing and piloting.** Which jurisdiction uses the format first, and
  when the format is declared stable, need a pilot.

The pending clauses and the open review points are listed in the
[README](README.md), each with what would settle it.
