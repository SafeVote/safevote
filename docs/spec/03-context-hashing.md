# 3. Context chain and hash inputs

## 3.1 The hash function

Write `H(label, x1, …, xn)` for

```
hash( "sv2/" ‖ label ‖ 0x00 ‖ enc([x1, …, xn]) )
```

where `hash` is the suite's hash (§1.4), `label` is one of the ASCII labels
below, `0x00` is one zero byte, and `enc([x1, …, xn])` is the deterministic-CBOR
encoding ([chapter 2](02-encoding.md)) of the array of the listed fields. Each
field is encoded by its type: a group element or scalar as its suite-fixed-width
byte string, an index or count as a `uint`, a token as a text string, a nested
statement as its array. Because the encoding is self-delimiting and
deterministic, the prover and an independent verifier compute identical bytes.

A challenge scalar is the hash output mapped to the group order by the suite's
hash-to-scalar (`h2s`, §1.3). There is no separate reduction rule in this
document; it is a suite property, so nothing here assumes a 256-bit order.

The single prefix `sv2/` and the label replace the several domain prefixes of
`sv-box-1`. No other prefix is used.

## 3.2 The context chain

The frozen inputs are hashed in one order. Each step takes the previous digest
as its first field, so every later object depends on all earlier ones.

```
H_S = H("suite", suite)
H_D = H("definition", H_S, definitionBytes)
H_R = H("roll", H_D, rollRoot, rollSize)
H_K = H("keys", H_R, n, k, ceremonyHash, K, shareKeys, authorityKeys)   ← election code
H_B = H("ballot", H_K, voterTag, credentialId, revision, styleId)
```

- `suite` is the suite object of §1.4. `definitionBytes` is the encoded
  [definition](04-definition-policy.md) body.
- `rollRoot` is the Merkle root of the [roll](05-roll-credentials.md) tree and
  `rollSize` its leaf count.
- `H_K` is the **election code**: `n`, `k`, the hash of the
  [ceremony record](09-guardians.md) `ceremonyHash`, the joint public key `K`,
  the list of guardian verification keys `shareKeys`, and the authority keys
  (issuer, reviewer, intake, witnesses, canvass). Its 64-character rendering is
  the election code of the [glossary](../glossary.md).
- `H_B` is the per-ballot context. `voterTag` is the tag of
  [chapter 6](06-ballot.md) (the handle in the public case).

## 3.3 Per-proof hash inputs

Each proof's challenge hashes its full statement: the per-ballot (or per-keys)
context, the public indices, the ciphertext under proof, and the proof's own
commitments. The verifier recomputes the commitments from the response and the
challenge and feeds them in. Field order is exact.

| proof | label | fields, in order |
| --- | --- | --- |
| selection (0/1), option j | `selection` | `H_B, contestId, j, α, β, R0, T0, R1, T1` |
| limit (0..L) over contest aggregate | `limit` | `H_B, contestId, L, Aα, Aβ, then per branch t: Rt, Tt` |
| rank range (0..ranksAllowed), candidate c | `rank` | `H_B, contestId, c, α, β, then per branch t: Rt, Tt` |
| share (partial decryption), column j | `share` | `H_K, canvassRoot, stage, guardian, Yᵢ, A, B, F, gw, Aw` |
| guardian knowledge | `guardian` | `H_D, n, k, i, allCoeffCommitments, transportPub, proofCommitments` |
| mix (open path) | `mix` | PENDING(shuffle-algorithm) — the statement and its field order follow the chosen proof of shuffle |

- `α, β` are the two components of the ciphertext under proof; for the limit and
  rank proofs `Aα, Aβ` are the components of the contest (or candidate)
  aggregate. `Rt, Tt` are the recomputed branch commitments.
- The selection, rank, limit and share proofs are "strong Fiat–Shamir": the
  statement and the context are inside the hash. This is the binding Lean
  proves today for the 0/1 and share proofs (`bit_input_fixes`,
  `share_input_fixes`); the limit and rank proofs are the same shape over an
  aggregate, which makes the contest-level binding (`contest_input_fixes`)
  provable without a JSON digest. The binding to `H_B` ties each proof to one
  voter and revision, so a proof cannot be replayed under another credential.
- `canvassRoot` is the Merkle root fixed at the canvass [close](08-lifecycle.md);
  binding the share proofs to it ties decryption to one closed record.

## 3.4 The tracker

The **tracker** is the hash of the ballot header without its signature:

```
tracker = H("tracker", context, handle, credentialId, revision, styleId,
            voterTag, parts)
```

where `parts` is the list of `[contestId, partDigest]` pairs. The voting-key
signature in the header is over `tracker`. Because each `partDigest` is the hash
of a ballot part ([chapter 6](06-ballot.md)), the tracker fixes every part: an
accepted tracker determines the whole ballot or exhibits a hash collision. The
receipt and the cast-as-intended check ([chapter 11](11-cast-as-intended.md))
use this tracker.

## 3.5 Nonce derivation

All encryption randomness in one ballot derives from one 32-byte **seed** by
labelled hashing, so a ballot is reproducible from `(seed, marks, H_B)`
([chapter 6](06-ballot.md), and the draft check in
[chapter 11](11-cast-as-intended.md)):

```
nonce(contestId, column, use) = h2s( H("nonce", seed, contestId, column, use) )
```

`use` is a token distinguishing the encryption nonce from each proof's blinding
nonce (`"enc"`, `"sel0"`, `"sel1"`, `"limit"`, `"rank"`, …). The seed itself is
never published for a counted ballot; it is revealed only for a challenged
draft, which is discarded.
