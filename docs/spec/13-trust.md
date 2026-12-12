# 13. Trust assumptions

This chapter states, per property, who must be honest and which hardness
assumptions the property rests on — and, as important, which it does **not**
rest on. It does the same for every value an election authority can choose. It
does not argue for or against remote voting; it records what the format relies
on.

## 13.1 Two adversaries

The threat model names two adversaries, and the format defends against both:

- **(a) classical erosion.** Classical cryptanalysis that erodes today's sizes,
  RSA-2048 and 256-bit elliptic curves first. Larger parameters, or a group that
  is neither, answer (a).
- **(b) discrete log and factoring become easy at every size.** A quantum
  computer, or a classical algorithm of the same reach (the "P = BQP" worry).
  Only families built on other mathematics — lattices, hash-based signatures,
  information-theoretic hiding — answer (b). A hybrid must stay secure if either
  of its families holds, and must be no weaker than today if its lattice half
  fails.

## 13.2 What the proof checks establish without number-theoretic assumptions

The integer arithmetic covers binary and non-binary marks. The current
[signed contest definition](../../SafeVote/Format2/DefinitionRules.lean)
uses one bit per option and a separate limit for the contest.
[Aggregation](../../SafeVote/Format2/SumAggregate.lean) preserves the sum of
the supplied openings. The [column theorem](../../SafeVote/Format2/SumShares.lean)
`Checked.honest_total` identifies the reported total given an aggregate
opening below the group order and honest factors for the sharing polynomial.
It does not derive those hypotheses from a single accepting transcript.

The draft's sum-path soundness argument relies on the verifier's arithmetic
and the suite hash modelled as a random oracle. The probability that an
adversary can force a suitable hash value remains unformalised
([assurance notes](../assurance.md)). The argument does not rely on the
difficulty of factoring or discrete logarithms. On the open path, preserving
the grouping of marks into ballots also requires a sound shuffle (§13.5).

**Against a quantum attacker** the same holds with a weaker bound. Each of
these proofs is a Σ-protocol in which a false statement has, for any first
message, at most one challenge it can answer, and the challenge space is the
whole scalar field. For such protocols the Fiat–Shamir transform stays sound
when the attacker may query the hash in superposition: "If Σ is
computationally/statistically sound against a static adversary then FS[Σ] is
computationally/statistically sound against an adaptive adversary" (Don, Fehr,
Majenz and Schaffner, CRYPTO 2019, Corollary 13), at a loss that grows with
the square of the number of queries (Theorem 8). On the reference suite, with
256-bit challenges, forging a proof by search then takes on the order of
2^128 quantum queries to the hash *(estimate)*. A quantum attacker gains no
other way to prove a false total: nothing in these proofs rests on the group
problem it can solve.

SHA-256 is the structural hash of the format
([§3.1](03-context-hashing.md#31-the-hash-function)): the tracker, the
election code, the roll and the log rest on it. A challenge is derived by the
suite's hash from the statement itself, never from a digest of it, and is a
scalar of the group
([§1.5](01-notation-suites.md#15-the-suite-hash-and-hash-to-scalar)); on the
reference suite that hash is SHA-256 as well. Closes and count rows may
carry further fingerprints ([§8.1](08-lifecycle.md)). When a close includes
a verified SHAKE256 fingerprint, replacing covered bytes while preserving
both signed digests would require both hash functions to fail. The test
close producer omits this optional fingerprint.

## 13.3 Where the assumptions sit

Hardness assumptions sit in four places, all outside the argument of §13.2:

- **Ballot secrecy** rests on the ciphertext type. Under `dl` it rests on the
  discrete-log problem of the suite group, on fewer than k guardians
  colluding and, on the open path, on the secrecy of at least one mixing
  guardian's permutation. A large enough group, or one that is not a 256-bit
  curve, answers (a). Nothing in `dl` answers (b): §13.4.
- **Signatures** (only eligible voters' ballots count; only authorised
  decisions, amendments, closes and exports) rest on the signature types. For
  every role this specification controls these are hybrids
  ([§5.2](05-roll-credentials.md)), so they hold if either family holds, and
  the rows a record is read from for as long as it is kept carry a third,
  hash-based part. The exception is a voter's platform credential (§13.8).
- **The proof of shuffle** on the open path rests on the binding of
  discrete-log commitments while the canvass runs: §13.5.
- **Share transport** rests on a hybrid KEM
  ([§9.3](09-guardians.md)). It keeps a share from anyone who records the
  ceremony. It does not give the votes long-term secrecy, because under `dl`
  the decryption key follows from the public joint key without any share; it
  ensures that the transport is never the weakest point.

## 13.4 What a published ballot discloses

Every ballot body is public ([§7.7](07-log.md)). Under the type `dl` a ballot
part is a list of ElGamal ciphertexts in the suite group. Two things open such
a ciphertext: the shares of k guardians, or the discrete logarithm of the joint
key K, which is itself public.

**The exposure.** Anyone who kept a copy of the record can open every ballot in
it after a break of the suite group, whenever that break comes and however
long after the election: by adversary (b) at any group size, and by adversary
(a) where the suite is a curve that erosion reaches. Destroying the guardians'
shares, ending the serving of the record and deleting the office's own copy do
not change this, because the copy is already made.

**What such a person learns** is how each credential voted. The header beside
the ciphertexts names the handle and the credential, and neither is a name.
Naming the voter behind a handle needs the office's private eligibility file
([§5.5](05-roll-credentials.md)), or other knowledge that ties a person to a
credential.

**What does not change.** A later break opens votes; it does not alter them.
A closed record is fixed by its closes, whose signatures are hybrid. Its
sum-path totals stay checkable on the hash alone (§13.2), and its shuffles
were proven before the break (§13.5).

**The basic trade.** A record that lets anyone check the count without any
hardness assumption must contain data that fixes each vote, so the secrecy of
that data is computational. A record that hides each vote whatever is later
computed cannot fix it unconditionally, so the soundness of its count is
computational. `dl` takes the first side. A commitment type takes the second:
such schemes give "universally verifiable voting schemes with a perfectly
private audit trail (PPAT) and practical complexity" (Cuvelier, Pereira and
Peters, ePrint 2013/216, abstract), and their count is sound while the
commitments bind.

PENDING(forward-secret-ballot): the exposure is to be closed by a ballot type
that anyone can verify from the public record and that keeps the vote secret
after a break of the group. Two identifiers are reserved for it
([§6.3](06-ballot.md)): `commit`, a commitment in the public record with the
opening carried to the guardians under a transport that answers (b); and
`dl-lattice`, a ciphertext split between a discrete-log part and a lattice
part. Whichever is registered states, in this chapter, what the count and the
secrecy rest on under it. Until then an authority that declares `dl` declares
this exposure with it, and the list of the election's rules
([§4.13](04-definition-policy.md)) shows the type.

### What each ballot design lets you check

The running test election uses sealed ballots and opens totals per option.
The [ballot registry](06-ballot.md#63-ciphertexts) accepts only `dl`.
The other four designs are proposals. In every design, published totals can
disclose a vote, for example when only one person voted in a reported group.

1. **Sealed ballot (`dl`, implemented).** The public record puts your encrypted
   marks beside your voting credential. Enough guardians acting together can
   open those marks. Anyone with a copy can also read them after a break of
   the group’s discrete logarithm problem, even if the guardians destroyed
   their shares. Identifying you also takes a link to your credential. For a recount, the public gets the signed
   closes, ballot proofs, totals and guardians’ proofs of opening the sums.
   For the same authenticated set of ballots, the draft’s argument that a
   false sum will fail these checks rests on the suite hash, even if discrete
   logarithms become easy during voting. The Lean plaintext theorem assumes
   valid openings and correct guardian factors.
   [Sum check](10-tally.md#101-the-sum-path-in-full) · [Proof assumptions](#132-what-the-proof-checks-establish-without-number-theoretic-assumptions)
2. **Share each vote among the guardians (proposed for totals).** The public
   gets a commitment for each mark, a proof that the mark is allowed, and each
   guardian’s sum of shares over the same fixed set of ballots. Anyone could
   combine those sums and check the total against the combined commitments.
   A commitment on its own hides your mark even after a group break. Enough
   individual shares reveal it. Guardians must protect those shares and their
   envelope keys, including copies. The proposal uses both classical and
   post-quantum protection for delivery. In the original [sharing
   design](https://ir.cwi.nl/pub/1953), knowledge of discrete logarithms
   during voting could let a voter supply shares that change the total.
   The [additional Lean check](shared-openings.md) proves an exact count
   of legal votes from the shares received by at least `2k − 1` honest
   respondents with consistent masks. It models public replay of disputed
   shares. Real delivery, secrecy of the masks and independent review
   remain open.
3. **Keep opening data in a private guardian store (proposed for opening
   whole ballots).** The public would see commitments, a proof that they were
   shuffled, and the opened ballots after shuffling. Anyone could check the
   shuffle and those openings. Keeping this audit trail alone need never
   reveal the original order of the ballots. Someone who copies the private encrypted
   opening data and later breaks its encryption could recover the original
   marks. Guardians must protect and erase that data and its backups, and at
   least one mixer must keep its permutation secret. Correct counting depends
   on the commitments binding each voter during voting and on the shuffle
   proof remaining sound during the count.
   [Cuvelier, Pereira and Peters, §6.2](https://eprint.iacr.org/2013/216.pdf#page=15) · [Fit to Format 2 and custody requirements](../private-opening-store.md)
4. **Split the seal between two kinds of encryption (`dl-lattice`, reserved).**
   The public would keep both encrypted parts. The intended rule is that your
   mark stays hidden while either family of encryption holds and the keys
   stay in custody. Someone who keeps the record and later breaks both could
   read it. A recount would need public evidence that the two parts encode
   a single legal mark together and that the guardians opened the lattice
   total correctly. These proof rules are still open, so the proposal has no
   established count guarantee. [Reserved ballot types](README.md#forward-secret-ballot)
5. **Prove eligibility without a public link to the voter (proposed).** The
   public would see a ballot with a proof of voting rights. The secrecy of the
   mark and the check on its count would still come from the ballot type used
   underneath. With `dl`, a future group break could expose the mark. Linking
   it to you could take as little as a connection log that identifies you.
   An implementer would need public evidence that only eligible voters contributed and at
   most one ballot counted per voter. Publishing who voted or voiding one voter’s ballot would
   require a way to reconcile those rules with anonymity. The current format
   uses the public handle for selection and voiding.
   [Current eligibility and replacement rules](04-definition-policy.md#415-what-no-definition-can-switch-off)

## 13.5 What a proof of shuffle rests on

The sum path needs no shuffle. The open path adds one proof of shuffle per
stage ([§10.2](10-tally.md)), and a compact proof of shuffle is an *argument*:
its soundness is computational. Under the registered type `tw-rows` the mixer
commits to its permutation with Pedersen commitments in the suite group. Its
authors say of that scheme that "The binding property is known to hold under
the discrete logarithm assumption", and of their proofs: "We construct
protocols that are sound under the assumption that the binding property of
the above protocol is not violated" (Terelius and Wikström, "Proofs of
Restricted Shuffles", AFRICACRYPT 2010, section 2). The other compact
argument that was weighed rests on the same thing: "The commitment is
computationally binding under the discrete logarithm assumption", and the
protocol is secure "as long as the commitment scheme is computationally
binding" (Bayer and Groth, "Efficient Zero-Knowledge Argument for Correctness
of a Shuffle", EUROCRYPT 2012, full version, §2.3 and §2.4). A mixing
guardian that can compute discrete logarithms between the generators of the
commitments while it mixes can open a commitment in two ways and so prove a
shuffle it did not perform.

- **When.** The break has to be in hand during the canvass, and the one who
  uses it has to be a mixing guardian. A break that comes after the canvass
  alters no finished stage.
- **What stays on the hash alone.** For a contest that is counted by adding
  marks per option — vote for one, vote for N, approval, cumulative — the
  cross-check of [§10.3](10-tally.md) requires each option's total over the
  opened ballots to equal its homomorphic total under the assumptions of §13.2.
  A false shuffle cannot change such a total and pass.
- **What does not.** Which marks stand together on one ballot. A false
  shuffle that regroups marks into other ballots and keeps every total passes
  the cross-check. Everything that is computed from whole ballots therefore
  rests on the proof of shuffle: the outcome of a ranked contest, where the
  cross-check fixes each candidate's sum of ranks and not the rankings; the
  text of a write-in; the remade paper and the cast vote record of one
  ballot; and rules that span contests.

The identifier `hash-only` is reserved for a proof of shuffle whose soundness
needs only the hash, for example one in which the mixer publishes further
shuffled copies and the hash decides which way each is opened, at many times
the size and the time *(estimate)*. It is not specified
([§10.2](10-tally.md)).

## 13.6 Per-property summary

| property | who must be honest | rests on | does not rest on |
| --- | --- | --- | --- |
| a sum-path total matches the counted ciphertexts | no one (anyone checks the record) | the suite hash as a random oracle (unformalised); verifier arithmetic | factoring; discrete log |
| a per-option total of an open-path contest | no one | the same, through the cross-check | the proof of shuffle |
| grouping of marks into ballots, ranked outcomes, write-in text (open path) | no mixing guardian breaks the commitment group during the canvass | the binding of the shuffle's commitments (§13.5) | a break after the canvass |
| only eligible voters' ballots count | issuer and reviewer (the roll); the voter's device | the voter's credential signature; the issuer's and reviewer's signatures | — |
| only authorised amendments, decisions, closes and counts | the issuer and the reviewer together; the respective quorum | hybrid signatures, three-part on the rows of [§5.2](05-roll-credentials.md) | a single family |
| the record is fixed and agreed | of two quorums, the members they share (§13.7) | the witnesses' lines; SHA-256, and for a closed record its further fingerprints | a single signature family |
| ballot secrecy while the group holds | fewer than k guardians collude; the voter's device; on the open path one mixing guardian | the ciphertext type: for `dl`, discrete log in the suite group | — |
| ballot secrecy after a break of the group | — | nothing under `dl` (§13.4) | — |
| identity kept off the ballot | the office holding the eligibility file | the hiding of salted SHA-256 commitments ([§3.6](03-context-hashing.md#36-derived-identifiers-and-commitments)), which is computational | — |

"Fewer than k guardians collude" is the standard threshold assumption; the
affiliation rule ([§9.1](09-guardians.md)) blocks one affiliation from
reaching k.

## 13.7 What each declared choice rests on

An authority chooses among registered values
([§4.12](04-definition-policy.md)). This table gives, for each value, where
its rule is and what the properties above rest on under it, so that two values
can be compared from the text.

| field | value | rule | under this value |
| --- | --- | --- | --- |
| `suiteId` | `sv2-int4096-sha256` | [§1.4](01-notation-suites.md) | Discrete log in a 4096-bit prime field. Answers (a); does not answer (b). The running ballot and tally checks use this suite. Outside the bounds on a voter's phone except for a short ballot ([§6.9](06-ballot.md)). |
| | `sv2-p384-sha512` | | Discrete log in P-384. Answers (a); does not answer (b). A quarter of the bytes and about a tenth of the browser's time; about 1.5 times the Lean verifier's time. Membership of a point rests on the curve's point count (§13.10). |
| contest `ciphertextType` | `dl` | [§6.3](06-ballot.md) | Count on the sum path: the hash alone; on the open path: see `tally` and `shuffle` below. Secrecy while the group holds: fewer than k guardians. Secrecy after a break of the group: none (§13.4). |
| contest `tally` | `sum` | [§10.1](10-tally.md) | Publishes totals per tally group and nothing about a single ballot. Soundness: the hash alone. |
| | `open` | [§10.2](10-tally.md) | Publishes the marks of every ballot for the contests of its mix unit, in shuffled order. Per-option totals: the hash alone. Grouping into ballots: the shuffle type (§13.5). Unlinking from the voter: one mixing guardian keeps its permutation secret, and the group holds. A rare combination of marks, a long ranking or a write-in text can single a ballot out for someone who knows what to look for. |
| contest `shuffle` | `tw-rows` | [§10.2](10-tally.md) | That the opened ballots are the counted ballots, each with its own marks: discrete logarithms in the suite group at the time of mixing, and the suite hash (§13.5). Per-option totals do not depend on it. |
| contest write-in mode | `registered` | [§6.7](06-ballot.md) | No free text enters the record. |
| | `counter` | | The number of write-in votes is a sum-path total. The text is shuffled on its own and opened only where the write-in total could change the outcome. |
| | `open` | | The text is opened with its ballot. Free text can mark a ballot. |
| `policy.replacement` | `last-counts` | [§8.4](08-lifecycle.md) | A voter overrides any earlier ballot of the handle until the close of voting, including one cast under pressure or with a stolen key. The record shows how often each handle voted. |
| | `reissue` | | A further ballot needs a roll amendment signed by the issuer and the reviewer. Recovery from a stolen key rests on the office. |
| | `none` | | One ballot per handle. A ballot cast with a stolen or forged key stands unless the canvass rejects it, and the voter's remedy is then another channel. |
| `policy.precedence` | an ordered list of channels | [§8.4](08-lifecycle.md) | Which return counts where a voter returns in two channels. The record shows the `not-counted` decision; that the other return exists rests on the canvass. |
| `policy.acceptance` | `auto` | [§8.3](08-lifecycle.md) | An admitted ballot counts unless a canvass key rejects it. |
| | `reviewed` | | A ballot counts only once a canvass key accepts it. A ballot the canvass never decides does not count; the record shows which those are. |
| `policy.credentialTypes` | `voter-hybrid-prf` | [§5.3](05-roll-credentials.md) | Authenticity of a ballot: the hybrid signature, both adversaries. The key exists wherever the passkey does and is as well kept as the passkey account. |
| | `voter-hybrid` | | The same signature. The key is as well kept as the device's key store, or as the file and its passphrase. |
| | `webauthn-es256` | | Authenticity of a ballot: ECDSA on P-256 alone, neither adversary (§13.8). The key stays in the authenticator. |
| `policy.castAsIntended` | `draft-check` | [§11.1](11-cast-as-intended.md) | A device that encrypts other marks than the voter's is caught when the draft it built is challenged. Detection rests on voters who challenge, and on the device not knowing in advance which draft will be cast. |
| | `second-device` | [§11.2](11-cast-as-intended.md) | The recomputation and the inclusion check run on a device the first one does not control. |
| `policy.minimumGroupSize` | a number m | [§10.5](10-tally.md) | No published subtotal and no shuffled unit covers fewer than m ballots, except where no larger set exists. A small m shows how small groups voted. |
| `authorities.guardians` | k of n | [§9.1](09-guardians.md) | Secrecy: fewer than k collude. The count needs k: the absence of n − k + 1 guardians stops it. |
| `authorities.witnesses`, `authorities.canvass` | a threshold t of m members | [§7.4](07-log.md), [§8.1](08-lifecycle.md) | Two differing closes of one kind need at least 2t − m members to have signed both; with t at or below half of m, none. |

Two things bear on the same properties and are not declared choices today.
Under the public voter tag the log shows which handles returned a ballot, and
the canvass may add a signed list of the handles with a counted return
([§5.6](05-roll-credentials.md)); naming a voter needs the office's file in
either case. And a close carries the fingerprints its signers wrote
([§8.1](08-lifecycle.md)): with `shake256-48` a closed record fixes its
content while SHA-256 or SHAKE256 holds, without it while SHA-256 holds.

## 13.8 Platform algorithms on the voter's side

**What rests on platform algorithms.** With the credential types
`voter-hybrid-prf` and `voter-hybrid`, nothing a verifier checks: the ballot's
signature is of this specification's hybrid type. With `voter-hybrid-prf` the
passkey supplies a secret through the `prf` extension (WebAuthn Level 3,
§10.1.4) and its own signature is never verified, so the passkey may use any
algorithm its platform gives it. With a `webauthn-*` type the ballot's
signature is the platform's, today ECDSA on P-256. This is the one place a
voter's role may rest on a single primitive, and only because the credential
is taken as the platform gives it: `sv2` adds no second key or co-signature of
its own beside it ([§5.3](05-roll-credentials.md)). With every type, the page
the voter runs is authenticated by the web's certificates, which are the
platform's as well.

**What bounds the exposure of a `webauthn-*` type.** A forged signature reads
no vote and alters no other voter's ballot. It lets the forger submit a ballot
under one credential per forgery, through the intake, while voting is open.

- *Anchoring bounds rewriting, not insertion.* Once an entry is in a
  checkpoint the witnesses cosigned, with keys that are hybrid, it cannot be
  removed, reordered or shown differently to different people. That does not
  stop a forged signature from adding a ballot in the first place. After the
  close of voting nothing can be added at all, and the closes carry three-part
  signatures.
- *Detection.* A forged ballot is an entry of the log with the voter's handle.
  A voter who votes sees it in the status of their own ballot
  ([chapter 11](11-cast-as-intended.md)); a voter who does not can find their
  handle among those that returned a ballot
  ([§5.6](05-roll-credentials.md)). Detection depends on the voter looking.
- *Recovery follows the replacement rule.* Under `last-counts` the voter casts
  again; under `reissue` a signed amendment voids the forged ballot; and a
  canvass decision that rejects it lets the voter's own earlier ballot count
  again ([§8.3](08-lifecycle.md)). Under `none` a forged ballot takes the
  handle's one remote ballot: the canvass can reject it, and the voter's
  remedy is another channel.

Insertion is therefore detected and recovered from, not prevented. An
authority that lists a `webauthn-*` type declares this with it.

**What the platforms' designers have published.** The IANA registry of COSE
algorithms (as updated on 13 November 2026) lists ML-DSA-44, ML-DSA-65 and
ML-DSA-87 as −48, −49 and −50, each recommended, with RFC 9964 as the
reference; it assigns no identifier to a composite of two signature algorithms
or to SLH-DSA. It marks the name ES256 (−7) as deprecated in favour of the
fully specified ESP256 (−9), while WebAuthn Level 3 (W3C Recommendation, 25
August 2026) asks relying parties to keep requesting −7 and states that within
WebAuthn the two "represent the same thing". The FIDO Alliance's server
requirements for WebAuthn Level 3 and CTAP 2.3 (review draft, 26 February
2026) list ES256 among the required algorithms and ML-DSA-44, -65 and -87
among the recommended ones. Apple's developer reference for passkey algorithms
names one, ES256. Among credential managers and security keys, 1Password
announced that "Starting on version 8.12.44, 1Password will support using the
post-quantum safe algorithm, ML-DSA, for passkeys", though "creating an ML-DSA
passkey isn't supported on iOS or through the native macOS autofill
extension", and Yubico opened a public beta on 3 November 2026 for "Passkey
generation and authentication based on the Post-Quantum ML-DSA algorithm",
described as "early access for testing and evaluation, not production use".

**How an upgrade is taken up.** `sv2` consumes the passkey standards as their
designers upgrade them and defines no second standard beside them. A stronger
platform algorithm enters as a new `webauthn-<name>` entry of the credential
registry under the admission rule of [§5.3](05-roll-credentials.md), and an
authority adds it to `policy.credentialTypes`. Nothing else in the format
changes. A first platform upgrade to ML-DSA alone would rest on lattices
alone, bounded as above.

## 13.9 Connections

The record is public, so a connection to the intake protects no vote: what a
voter's device submits is what the log publishes. A connection protects the
link between a network address and a submission, and it carries the page the
voter runs. Every endpoint of a deployment offers and prefers a hybrid key
exchange: X25519MLKEM768, which RFC 10024 (August 2026) registers as
recommended, or SecP384r1MLKEM1024, which the same RFC registers. Between a
deployment's own services — the intake, the witnesses, the hosts of the
record, the tools of the office — a hybrid key exchange is REQUIRED. At the
voter's edge it cannot be required while supported browsers lack it; there a
connection may fall back to a classical exchange, and what a recording of it
can later yield is that link and nothing about the vote that the record does
not publish.

## 13.10 Which suites answer which adversary

The suite registry ([§1.4](01-notation-suites.md)) marks, per suite, whether it
answers (a), (b) or both. The integer reference suite and any elliptic-curve
suite rest on discrete log, so they answer (a) — with a large enough group, or
one that is not a 256-bit curve — and not (b). No suite of this draft answers
(b) for the secrecy of the vote. (b) is answered for authenticity by the
hybrid signature types and for the ceremony's traffic by the hybrid
transport; for the secrecy of a published ballot it is answered by nothing
until PENDING(forward-secret-ballot) is settled (§13.4). A reader can see from
the suite's `security basis`, the ciphertext type and §13.7 what a given
definition does and does not withstand.

**Membership on the curve suite.** On `sv2-p384-sha512` a verifier accepts a
decoded point as a group element. That rests on the curve having exactly n
points, so that every point of the curve lies in the group of prime order n.
The standard states it (SP 800-186, §3.2.1.4); it is not proven in Lean, where
the primality of n is. A verifier that is to rest only on machine-checked
facts also requires [n]P to be the identity for each decoded point, at about
four tenths more verification time *(measured: Lean 4.36, compiled, one core
of an Apple M5 Max laptop; 20.9 against 15.1 milliseconds per column,
composed from timed single operations)*. On the integer suite the membership
test is the power a^q itself and rests only on q being prime.
