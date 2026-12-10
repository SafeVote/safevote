# 3. Context chain and hash inputs

## 3.1 The hash function

Write `H(label, x1, …, xn)` for

```
SHA-256( "sv2/" ‖ label ‖ 0x00 ‖ enc([x1, …, xn]) )
```

where `label` is one of the ASCII labels of this chapter, `0x00` is one zero
byte, and `enc([x1, …, xn])` is the deterministic-CBOR encoding
([chapter 2](02-encoding.md)) of the array of the listed fields. Each field is
encoded by its type: a digest as a 32-byte string, a group element or scalar as
its suite-fixed-width byte string, an index or count as a `uint`, a token as a
text string, a list or nested statement as an array. Where this chapter writes
a field in brackets, such as `[α, β]` or `[[R_0, T_0], …, [R_B, T_B]]`, the
field is that nested array. Because the encoding is self-delimiting and
deterministic, the prover and an independent verifier compute identical bytes.

**One rule for digests.** Every structural digest of the format is SHA-256 and
32 bytes wide: the body digest and the blob address ([§2.4](02-encoding.md)),
the digest of a ballot part, the Merkle trees of the roll and the log (RFC 6962
hashing), every value written `H(…)` in this chapter — the context chain, the
row id and the tracker, the election code — and every commitment of §3.6. The
reason is that the log formats this specification consumes fix it: RFC 6962
hashes leaves and nodes with SHA-256, and the C2SP checkpoint carries a
SHA-256 root. A second hash for the rest of the record would give a verifier
two functions to get right and would not strengthen the log.

**What the suite owns.** A challenge, a nonce or another derived scalar is
`h2s(label, x1, …, xn)`: the suite's hash over the same prefix, label and
encoded fields as `H`, reduced to the group order
([§1.5](01-notation-suites.md#15-the-suite-hash-and-hash-to-scalar)). The
suite's hash derives challenges, nonces, scalars and the seeds of generators,
and nothing else. On the reference suite it is SHA-256, so there
`h2s(label, …)` is `H(label, …)` read as an integer and reduced; a suite over a
larger order names a wider function. The statement under proof is always among
the fields themselves, and the context values of §3.2 enter beside it as
32-byte fields, so no proof's soundness rests on a 32-byte structural digest.
Nothing in this chapter assumes a 256-bit order.

**Why 32 bytes.** A structural digest needs collision resistance only against a
party who prepares both contents before either is fixed, and second-preimage
resistance against everyone else. The transition report of the United States
standards body places a collision search on SHA-256 in its security category 2
and a preimage search in category 5, the highest (NIST IR 8547, tables 1 and
8). The European catalogue of agreed mechanisms keeps SHA-256 agreed "even in
contexts where quantum security is sought" and adds that "the quantum security
level of these functions could arguably drop under 128 bits: in contexts where
quantum security is sought, the use of 384-bit output hash functions is
recommended" (ECCG Agreed Cryptographic Mechanisms 3.0, December 2026,
note 4). A generic collision search on a 256-bit digest costs about 2^128 hash
computations classically, and about 2^85 quantum queries when a quantum memory
of the same order is available *(estimate)*. The format answers the second
remark without leaving the log formats it consumes: the closes and the count
rows carry a second fingerprint of the record under a function of another
design ([§8.1](08-lifecycle.md)).

The single prefix `sv2/` and the label replace the several domain prefixes of
`sv-box-1`. No other prefix is used.

## 3.2 The context chain

The frozen inputs are hashed in one order. Each step takes the previous digest
as its first field, so every later object depends on all earlier ones.

```
H_S = H("suite", suite)
H_D = H("definition", H_S, definitionDigest)
H_R = H("roll", H_D, rollHeadDigest)
H_K = H("keys", H_R, ceremonyHash, K, shareKeys)        ← election code
H_A(0) = H_K
H_A(m) = H("state", H_A(m − 1), amendId_m)
H_B = H("ballot", H_A(state), voterTag, credentialId, revision, styleId)
```

- `suite` is the suite object of [§1.4](01-notation-suites.md).
- `definitionDigest` is the body digest of the
  [definition](04-definition-policy.md): the definition is one
  content-addressed body, and `H_D` binds exactly those bytes.
- `rollHeadDigest` is the body digest of the `roll-head`
  ([§5.1](05-roll-credentials.md)), which holds the roll's size, its Merkle
  root, its per-unit ranges and the key salt.
- `H_K` is the **election code**. `ceremonyHash` is the digest of the
  [ceremony record](09-guardians.md) (§3.6), `K` the joint public key and
  `shareKeys` the list `[Y_1, …, Y_n]` of guardian verification keys in index
  order. The number of guardians, the threshold and every authority key are in
  the definition and so are already inside `H_D`. The 64-character rendering
  of `H_K` is the election code of the [glossary](../glossary.md).
- `H_A(m)` is the state after the m-th amendment of the definition, and
  `amendId_m` the id of that `definition-amend` row
  ([§4.9](04-definition-policy.md)). In a record without amendments the only
  state is `H_A(0) = H_K`.
- `H_B` is the per-ballot context. `state` is the state the ballot header
  names. `voterTag` is the tag of [chapter 6](06-ballot.md), which in its
  public form carries the handle; so `H_B` binds the version of the
  definition, the handle, the credential, the revision and the style.

**The context of a row id** ([§2.4](02-encoding.md)) is `H_D` for the ceremony
rows and the `lock` row, which exist before the election code does, and `H_K`
for every later row and for `received` and `refusal`.

The [integer reference chain](../assurance.md#format-2-election-context)
computes these intermediate digests from supplied evidence. The election
code and the encryption key must be derived from the same keys.

## 3.3 Per-proof hash inputs

Each proof's challenge is `h2s(label, fields…)` over its full statement: the
per-ballot (or per-keys) context, the public indices, the ciphertext under
proof, and the proof's own commitments. The verifier recomputes the commitments
from the responses and the challenges and feeds them in. Field order is exact.

| proof | label | fields, in order |
| --- | --- | --- |
| selection (range 0..B), column j | `selection` | `H_B, contestId, j, B, [α, β], [[R_0, T_0], …, [R_B, T_B]]` |
| limit (0..L) over the contest aggregate | `limit` | `H_B, contestId, L, [Aα, Aβ], [[R_0, T_0], …, [R_L, T_L]]` |
| share (partial decryption) | `share` | `H_K, canvassRoot, position, i, Yᵢ, [A, B], F, [U, V]` |
| readiness | `ready` | `H_K, i, Yᵢ, A, F, [U, V]` |
| guardian knowledge | `guardian` | `H_D, i, [C_0, …, C_{k−1}], transportPub, [U_0, …, U_{k−1}]` |
| mix (open path) | `mix` | PENDING(shuffle-algorithm) — the field order comes with the text of the shuffle type ([§10.2](10-tally.md)); whatever the type, the input and output ciphertexts of the stage are fields themselves, not digests of them |

- `α, β` are the two components of the ciphertext under proof; `Aα, Aβ` are the
  components of the contest aggregate. `R_t, T_t` are the recomputed branch
  commitments ([§6.4](06-ballot.md)). `B` is the column bound of the contest
  and `L` its `votesAllowed`; both are fixed by the definition and are in the
  input so that a proof for one bound cannot be read as a proof for another.
- In the share proof, `(A, B)` is the ciphertext being opened, `F` the
  guardian's factor, `Yᵢ` the guardian's verification key and `U, V` the
  recomputed commitments `g^v · Yᵢ^c` and `A^v · F^c`. `position` says which
  ciphertext of the tally this is:

  ```
  ["sum",  contestId, group, column]     sum path: tally group index, option column
  ["open", unit,      row,   index]      open path: mix unit, row of the final
                                         stage's output, ciphertext within the row
  ```

  A share proof therefore cannot be moved from one column, group, row or
  contest to another. `i` is the guardian's index.
- `canvassRoot` is the Merkle root fixed at the canvass
  [close](08-lifecycle.md); binding the share proofs to it ties decryption to
  one closed record. The readiness proof is made before any close and has its
  own label; its `A` is the readiness base of [§9.5](09-guardians.md) and it
  has no second component.
- In the guardian proof, `C_0 … C_{k−1}` are guardian i's coefficient
  commitments and `U_j = g^{v_j} · C_j^c` the recomputed commitments, one per
  coefficient ([§9.2](09-guardians.md)).
- The selection, limit and share proofs are "strong Fiat–Shamir": the statement
  and the context are inside the hash. This is the binding Lean proves today
  for the 0/1 and share proofs (`bit_input_fixes`, `share_input_fixes`); the
  [integer selection and limit proofs](../assurance.md#integer-contest-proofs)
  now have their own `Scope.input_fixes` theorem. They bind `H_B`, which
  commits to the handle, credential, revision and style. The key binding
  follows the context chain and has an explicit collision alternative.

## 3.4 The tracker

The **tracker** is the row id of the ballot header
([§2.4](02-encoding.md)):

```
tracker = H("id", H_K, "ballot-header", version,
            [voterTag, credentialId, state, revision, styleId, parts])
```

where `parts` is the list of `[contestId, partDigest]` pairs. The voter's
signature in the header is made over the bytes the tracker is the digest of
([§5.2](05-roll-credentials.md)) and is not part of the tracker, so two valid
signatures on one ballot are one ballot. Because each `partDigest` is the
body digest of a ballot part ([chapter 6](06-ballot.md)), the tracker fixes
every part: an accepted tracker determines the whole ballot or exhibits a hash
collision. The receipt and the cast-as-intended check
([chapter 11](11-cast-as-intended.md)) use this tracker.

## 3.5 Nonce derivation

All encryption randomness in one ballot derives from one 32-byte **seed** by
labelled hashing, so a ballot is reproducible from `(seed, marks, H_B)`
([chapter 6](06-ballot.md), and the draft check in
[chapter 11](11-cast-as-intended.md)):

```
nonce(contestId, column, use) = h2s("nonce", seed, H_B, contestId, column, use)
```

`use` is a token:

| `use` | value derived |
| --- | --- |
| `enc` | the encryption nonce of the column |
| `sel-u` | the blinding nonce of the true branch of the column's selection proof |
| `sel-c:<t>`, `sel-v:<t>` | the challenge and response of the simulated branch t (t in decimal) |
| `lim-u`, `lim-c:<t>`, `lim-v:<t>` | the same for the contest's limit proof, with `column` = 0 |
| `text:<t>` | the encryption nonce of chunk t of the write-in text of the slot whose column this is ([§6.7](06-ballot.md)) |

Number columns in canonical order from zero. Branch indices are the values
asserted, including zero. When skipping the true branch, retain the original
indices of the simulated branches. Number chunks from zero within each slot.
Write `<t>` as the shortest unsigned ASCII decimal in the use token, with
no sign or padding. The separate column field is a CBOR unsigned integer.

`H_B` is in the input so that a seed used again under another revision gives
unrelated nonces. The seed itself is never published for a counted ballot; it
is revealed only for a challenged draft, which is discarded.

## 3.6 Derived identifiers and commitments

Every identifier or commitment that this specification derives is given here.
A salt is 32 bytes from a cryptographic random generator, used once.

| value | derivation | notes |
| --- | --- | --- |
| `handle` | 32 random bytes chosen by the issuer | never derived from a name, a number or any other personal data |
| `credentialId` | the body digest of the `credential` body `[ctype, pub, rpIdHash?]` | the credential is fetched at `blob/<credentialId>` |
| `regCommit` | `H("reg-commit", salt, regId)` | `regId` is the registration-record id as a text string, exactly as the voter file gives it |
| affidavit `commitment` | `H("evidence-commit", salt, evidence)` | `evidence` is the `identity-evidence` array of [§5.5](05-roll-credentials.md) |
| mix unit `unit` | `H("mix-unit", H_K, group, contestIds, merged)` | the mix group's token, the unit's contest ids in order, and 1 for a merged unit, 0 otherwise ([§10.2](10-tally.md)) |
| `auditId` | `H("audit-id", H_K, unit, row)` | `row` is the array of the ciphertexts of one row of the last mix stage |
| mix input | `H("mix-input", H_K, unit, trackers)` | the trackers of the unit's ballots in log order ([§10.2](10-tally.md)) |
| readiness base | `h2g(H("ready-base", H_K))` | [§9.5](09-guardians.md) |
| `guardianRecord` | `H("guardian-record", H_D, commitIds, shareIds)` | the ids of the `ceremony-commit` rows by guardian index and of the `ceremony-share` rows by (from, to) |
| `ceremonyHash` | `H("ceremony", H_D, commitIds, shareIds, finalIds)` | adds the ids of the `ceremony-final` rows by guardian index |

The two salted commitments open with `(salt, value)`, which the election office
keeps in the private eligibility file ([§5.5](05-roll-credentials.md)). Their
binding rests on the collision resistance of SHA-256. Their hiding rests on
SHA-256 with a 256-bit salt and is computational: it is not the unconditional
hiding of a Pedersen commitment.
