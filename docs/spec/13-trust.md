# 13. Trust assumptions

This chapter states, per property, who must be honest and which hardness
assumptions the property rests on — and, as important, which it does **not** rest
on. It does not argue for or against remote voting; it records what the format
relies on.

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

The Lean theorems reduce a false selection, contest or share proof to a hash
equalling one forced value, without any assumption about factoring or discrete
logarithms. `recount_sound` carries this through to the tally: from an accepted
record, each total is the number of counted ballots that encrypt one. So the
correctness of the count — that the totals match the counted ciphertexts — does
not rest on the hardness of any number-theoretic problem, and in particular does
not fail under adversary (b).

Said exactly and without overclaiming: the one step that is not formalised is
the probabilistic argument that an adversary cannot make the hash take the
forced value — the random-oracle argument, which the [assurance notes](../assurance.md)
list as unproven, with SHA-256 modelled as a random oracle. Soundness of the
count therefore rests on SHA-256 behaving as a random oracle (an unformalised
step) and on the verifier's arithmetic, and on nothing about factoring or
discrete logarithms.

SHA-256 is the structural hash of the format
([§3.1](03-context-hashing.md#31-the-hash-function)): the tracker, the
election code, the roll and the log rest on it. A challenge is derived by the
suite's hash from the statement itself, never from a digest of it, and is a
scalar of the group
([§1.5](01-notation-suites.md#15-the-suite-hash-and-hash-to-scalar)); on the
reference suite that hash is SHA-256 as well. The closes and the count rows
carry a second fingerprint of the record under SHAKE256
([§8.1](08-lifecycle.md)), so that replacing bytes of a closed record without
changing its signed close would need both functions to fail.

## 13.3 Where the assumptions sit

Hardness assumptions sit in three places, all outside the count-correctness
argument above:

- **Ballot secrecy** rests on the hardness of the encryption group's problem (so
  it is a discrete-log assumption — answers (a) with a large enough or
  non-curve group, but **not** (b)), together with an honest threshold of
  guardians and, on the open path, the privacy of the shuffle. Long-term secrecy
  against (b) is not provided by the group; it needs an everlasting-privacy
  ciphertext type (PENDING(ciphertext-registry)), shuffling before long-term
  publication, and pruning of the pre-shuffle rows that link ballots to handles
  ([chapter 7](07-log.md)).
- **Signatures** (only eligible voters' ballots count; only authorised
  decisions, amendments, closes and exports) rest on the security of the
  signature types. For every role we control these are hybrids (§5.2), so they
  hold if either family holds — they answer both (a) and (b). The exception is a
  voter's platform credential (§13.5).
- **Share transport** (a share stays secret in transit) rests on the transport
  KEM, a hybrid for the reasons above (PENDING(share-transport)).

## 13.4 Per-property summary

| property | who must be honest | rests on | does not rest on |
| --- | --- | --- | --- |
| count matches counted ciphertexts | no one (anyone checks the record) | SHA-256 as a random oracle (unformalised); verifier arithmetic | factoring; discrete log |
| only eligible voters' ballots count | issuer and reviewer (the roll); the voter's device | voter credential signature; issuer/reviewer signatures | — |
| only authorised decisions/closes | the respective quorum | hybrid signatures / cosignatures | a single family (hybrid) |
| record is immutable and agreed | witness quorum | hybrid witness cosignatures; SHA-256 collision resistance | a single signature family |
| ballot secrecy (during the election) | fewer than k guardians collude; the voter's device | encryption group hardness; threshold; shuffle privacy | — (fails under (b) without §13.3 measures) |
| ballot secrecy (long term, vs (b)) | as above, for the retained public data | everlasting-privacy ciphertext type; shuffle-then-prune | the group alone |
| identity kept off the ballot | the office holding the eligibility file | the hiding of salted SHA-256 commitments ([§3.6](03-context-hashing.md#36-derived-identifiers-and-commitments)), which is computational | — |

"Fewer than k guardians collude" is the standard threshold assumption; the
affiliation rule (§9.1) blocks one affiliation from reaching k.

## 13.5 The platform-credential exception, assessed

When a voter signs with a platform credential (`webauthn-*`, §5.3), the
authenticity of "this ballot came from this voter" rests on the platform's
algorithm, which today (ES256) is a 256-bit curve. This is the one place a voter
role may rest on a single primitive, and only because it is a platform credential
taken as the platform gives it; `sv2` adds no second key or co-signature of its
own beside it.

What bounds the exposure — assessed, not assumed:

- **Anchoring bounds rewriting, not insertion.** Once a ballot's entry is in a
  checkpoint cosigned by the witnesses, whose keys are ours and hybrid, the log
  is fixed: a forger cannot later remove, reorder or equivocate about it. But
  anchoring does **not** stop a forged signature from inserting a ballot in the
  first place; it protects the record's integrity, not the authenticity of a
  single insertion.
- **Detection by the receipt and the participation list.** A voter who
  participates gets a receipt and checks inclusion and status
  ([chapter 11](11-cast-as-intended.md)); a ballot forged in their name shows up
  as a conflicting or unexpected status. A voter who does not participate can
  see from the published participation list (§5.6) that a ballot counted for
  them. So a forgery is detectable, though it is detected rather than prevented,
  and detection by a non-participating voter depends on that voter checking.
- **Recovery by the replacement rule.** Where `replacement` is `last-counts` or
  `reissue`, the genuine voter supersedes a forged ballot by casting again or
  through a signed amendment, and a canvass decision that rejects the forged
  ballot lets the voter's own earlier ballot count again
  ([§8.3](08-lifecycle.md)). Where it is `none`, a forged ballot takes the
  handle's one remote ballot: the canvass can reject it, and the voter's
  remedy is another channel. The policy therefore affects recoverability.

Because insertion is only bounded by detection and recovery, not prevented, the
**default** voter credential (`voter-hybrid-prf`) does not rest on the platform's
algorithm for vote authenticity at all: its signature is our hybrid. The
platform-signature type is offered for its comfort and hardware binding, with
this exposure recorded, not hidden.

## 13.6 Taking up a platform upgrade

Passkey standards are expected to be upgraded by their designers against the same
worries. `sv2` consumes those upgrades: a stronger passkey algorithm enters as a
new `webauthn-<cose-alg>` registry entry and a jurisdiction adds it to
`policy.credentialTypes`; nothing in the format changes, and no second standard
of ours is created. PENDING(voter-credential): the post-quantum and hybrid study
is collecting what FIDO, W3C, the COSE registry and the platform vendors have
published; cite it for the admitted COSE set when it reports.

## 13.7 Which suites answer which adversary

The suite registry (§1.4) marks, per suite, whether it answers (a), (b) or both.
Both the integer reference suite and any elliptic-curve suite rest on discrete
log, so they answer (a) — with a large enough or non-256-bit group — and not
(b). No suite in this draft answers (b) for vote secrecy by itself; (b) is
answered for authenticity by the hybrid signature and transport types, and for
long-term secrecy only by the §13.3 measures. A reader can therefore see, from
the suite's `security basis` row and this chapter, exactly what a given
configuration does and does not withstand.
