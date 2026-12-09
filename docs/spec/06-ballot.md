# 6. The ballot

## 6.1 Header and parts

A ballot is a small signed **header** plus one content-addressed **part** per
contest (B5). The header (`ballot-header`, [schema](schema.cddl)) carries the
context `H_K`, the handle, the credential id, the revision, the style, the
voter tag, the list of `[contestId, partDigest]` pairs, and the voting-key
signature over the [tracker](03-context-hashing.md#34-the-tracker). The tracker
is the hash of the header without the signature; it fixes every part.

Parts let a long ballot be streamed and verified in pieces, published per
contest, and given different tally paths. The verifier checks that the set of
`contestId`s is exactly the contests of the voter's style, and that each
`partDigest` is the SHA-256 of the corresponding part body.

A ballot part (`ballot-part`) holds, for its contest: the `columns` (one
ciphertext per option in canonical order), a `selection` proof per column, an
optional `limit` proof, optional `ranks` proofs, and an optional `writeIn`
field.

## 6.2 Randomness

All randomness in a ballot derives from one 32-byte **seed** by the labelled
derivation in [§3.5](03-context-hashing.md#35-nonce-derivation). The encryption
of column j in a contest uses `nonce(contestId, j, "enc")`; each proof's
blinding nonces use their own `use` labels. This makes the ballot reproducible
from `(seed, marks, H_B)` for the draft check
([chapter 11](11-cast-as-intended.md)) and makes test vectors deterministic.

## 6.3 Ciphertexts

A ciphertext is typed: `[ctype, parts]`. The reference type `dl` is exponential
ElGamal over the suite group: for a mark m, nonce r, and joint key K,
`parts = [α, β] = [g^r, K^r · g^m]`. Both components MUST be group elements
(the suite's membership test); every individual pad MUST be non-identity.

PENDING(ciphertext-registry): a hybrid ciphertext type (a discrete-log part and
a lattice part) and a commitment-consistent everlasting-privacy type are **one
registry entry each**, fixed by the post-quantum and hybrid study. The field is
typed now so they are additive, not a special case.

## 6.4 Selection proof (0 or 1)

Each column carries a two-branch Chaum–Pedersen proof that it encrypts 0 or 1,
as in the current [binary profile](../remote-profile.md) but under the `sv2`
hash input. For a ciphertext `(α, β)` the verifier recomputes, for t in {0, 1},

```
Rt = g^{vt} · α^{ct}          Tt = K^{vt} · (β / g^t)^{ct}
```

from the proof's responses `vt` and branch challenges `ct`, and requires

```
c0 + c1  ≡  H("selection", H_B, contestId, j, α, β, R0, T0, R1, T1)   (mod order)
```

The prover simulates the false branch and runs the real branch honestly, as in
`SafeVote/Profile/Crypto.lean`. Lean proves this binds the statement
(`bit_input_fixes`) and is specially sound (`bitOK`).

## 6.5 Selection limit (0 to L) by an L+1 branch proof

A contest states `votesAllowed` = L. Besides the per-column 0/1 proofs, the part
carries one **limit proof** over the contest aggregate
`(A, B) = (∏ α, ∏ β)`, proving the encrypted sum lies in `{0, …, L}` (B1). It is
an (L+1)-branch disjunctive Chaum–Pedersen proof: branch t asserts that
`(A, B / g^t)` encrypts zero. The verifier recomputes each branch's commitments
`Rt, Tt` and requires

```
Σ_{t=0}^{L} ct  ≡  H("limit", H_B, contestId, L, A, B, R0, T0, …, RL, TL)   (mod order)
```

This is the ElectionGuard 2.1 range-proof shape (§3.3.5, eq. 62), which the
2.1 change adopted for "lower computational cost and … smaller election
records". `checkContest` verifies it; `contest_one` generalises to "at most L
columns encrypt one", proven as `bitOK` is. Consequences:

- **Approval**: set L = option count; no limit proof is needed.
- **Cumulative / score**: `optionRange` = R > 1; each column carries a range
  proof 0..R of the same shape, and the limit proof bounds the total.
- **Undervotes** are reported as votes not used: the per-unit total is
  `L × (counted ballots of styles with the contest) − votes cast`
  ([chapter 10](10-tally.md)).
- **Blank / abstain**: an option of kind `blank` is a column like any other;
  L = 1 with a `blank` option is today's "Leave blank".

## 6.6 Ranked contests

For a ranked contest, the part carries one ciphertext per candidate holding its
rank (0 unranked, 1..`ranksAllowed`), each with a range proof 0..`ranksAllowed`
(label `rank`, [§3.3](03-context-hashing.md#33-per-proof-hash-inputs)). The
encrypted ballot proves ranges only; the jurisdiction's rule (transfers, ties,
skipped or repeated rankings) runs in the clear on the
[open path](10-tally.md), emitting a round-by-round certificate a small checker
verifies (B3). A long ranking can act as a signature (the "Italian attack"), so
the measures are a cap on `ranksAllowed`, per-contest independent shuffles where
no whole-ballot paper is needed, and a reserved tally-path id for round-by-round
encrypted counting. Ranked contests are specified here but are outside the
first-use conformance class ([chapter 12](12-verification.md)).

## 6.7 Write-ins (three modes, B2)

`writeIns = [slots, mode, maxBytes]`. The mode is declared per contest and must
be in `policy.writeInModes`:

- **`registered`**: write-in candidates who filed are ordinary options flagged
  `write-in`; no new cryptography. The definition accepts a signed option-list
  amendment before opening.
- **`counter`**: one extra 0/1 column per slot counts write-in votes; the text
  travels encrypted beside it (a `writein-field`) and is opened, after a
  shuffle, only if the write-in total could matter (ElectionGuard §3.3.9–3.3.10).
- **`open`**: the contest is on the open path and the text is a field of the
  ballot; the remade paper carries the name and the county adjudicates it.

Write-in text is UTF-8 in NFC, at most `maxBytes`, padded to a fixed length so
its presence does not show. Its embedding into group elements is a suite
property (§1.3): small integers in the exponent on the integer suite (decoded by
table lookup), a packing into points on a curve suite. `maxWriteInBytes` in the
verifier limits bounds it.

## 6.8 Marks and interpretation (B4)

The encrypted ballot records the voter's **marks** (which option is marked, a
rank, write-in text). The **count** is an interpretation function per contest
type. Rules that span contests (straight party, recall pairs, party-preference
contests, fusion lines) are `controls` entries with a rule id; on the open path
they are Lean functions applied in the clear, on the sum path the client applies
the rule before encrypting and the controlling contest is tallied on its own.
Identical marks give identical remade paper, so the county's certified scanner
rule and the engine's interpretation can be compared one for one
([chapter 10](10-tally.md)).
