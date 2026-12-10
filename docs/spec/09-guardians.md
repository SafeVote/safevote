# 9. Guardians

## 9.1 k of n

The definition's `authorities.guardians` is `[k, entries]`
([§4.4](04-definition-policy.md)): one entry `[index, key, recordKey,
affiliation]` per guardian, with the guardian's two keys and affiliation. The number of
guardians n is the number of entries, and any k of them can open the encrypted
totals. Polynomials are of degree k − 1; Lagrange weights are computed for any
quorum over the field of the group order (q is proven prime and `q_inverse`
exists). `weight`, `weight_sums` and `shareKeys_recombine` become one
interpolation lemma; `sound_total` holds for any k distinct indices.

**Validity** (rule 7 of [§4.6](04-definition-policy.md)). `2 ≤ k ≤ n`; the
indices are 1 to n; no one affiliation holds k or more entries, so no single
affiliation can decrypt alone. First-use default: n = 5, k = 3. The Swiss
ordinance's trust model — "one of four control components per group, leaving
open which one it is" may be considered trustworthy (OEV, Annex, 2.9.1.2) — is
the case n = k = 4.

## 9.2 The ceremony record

The key-generation ceremony is a replayable sequence of signed rows, each
signed by the identity key the definition declares for its guardian. They are
the first entries of the log ([§7.1](07-log.md)), in this order.

**1. `ceremony-commit`, one per guardian, by index.**

```
ceremony-commit = [i, commitments, transportPub, proof, signature]
```

Guardian i chooses a polynomial `P_i` of degree k − 1 with coefficients
`a_0, …, a_{k−1}`. `commitments` is `[C_0, …, C_{k−1}]` with `C_j = g^{a_j}`:
exactly k group elements. `transportPub` is the guardian's public key for share
transport (§9.3). `proof` is one proof of knowledge of all k coefficients:

```
proof = [c, [v_0, …, v_{k−1}]]            one challenge, exactly k responses
```

The verifier recomputes `U_j = g^{v_j} · C_j^c` for j = 0 … k − 1 and requires

```
c = h2s("guardian", H_D, i, [C_0, …, C_{k−1}], transportPub, [U_0, …, U_{k−1}])
```

This is the shape of ElectionGuard 2.1 (eq. 11): one challenge per guardian
and one response per coefficient. The proof ties the commitments and the
transport key to this definition and this guardian, and stops a guardian from
choosing its commitments as a function of another's.

**2. `ceremony-share`, one per ordered pair of distinct guardians, by (from,
to).**

```
ceremony-share = [from, to, wrapped, signature]
```

`wrapped` is the evaluation `P_from(to)`, wrapped for the recipient's
`transportPub` (§9.3). The recipient unwraps it and checks
`g^{P_from(to)} = ∏_m C_{from,m}^{to^m}` against the sender's commitments.

**3. `ceremony-final`, one per guardian, by index.**

```
ceremony-final = [i, guardianRecord, shareKey, jointKey, signature]
```

This row is signed with the guardian's record key
([§5.2](05-roll-credentials.md)). By it guardian i states that every share
addressed to it unwrapped and passed the check above; that `guardianRecord` is the digest
([§3.6](03-context-hashing.md#36-derived-identifiers-and-commitments)) of the
commit and share rows it used; and that it computed the joint key
`jointKey = K` and its own verification key `shareKey = Yᵢ`.

**What the verifier replays.** It requires exactly n commit rows with indices
1 to n, n(n − 1) share rows, and n final rows, in the order above, each signed
by the declared key of its guardian (`ceremony.signature`); every knowledge
proof to verify (`proof.guardian`); and it computes

```
K   = ∏_i C_{i,0}                    the joint key
Y_j = ∏_i ∏_m C_{i,m}^{j^m}          guardian j's verification key, j = 1 … n
```

Each final row MUST name the `guardianRecord` the verifier computes, the `Y_i`
of its guardian and `K`; `K` MUST NOT be the identity
(`ceremony.incomplete`). `ceremonyHash` and the election code follow
([§3.2](03-context-hashing.md#32-the-context-chain)). `ceremony_complete`
states that an accepted record implies K is the product of the constant
commitments and every share key is consistent with the commitments.

The one thing a public verifier cannot check is that the wrapped shares were
correct. Each guardian's final row is its signed statement that those addressed
to it were; a guardian that receives a bad share does not sign.

A ceremony that does not reach all n final rows is abandoned and run again
with fresh polynomials. An abandoned ceremony leaves no entry: a log begins
with one complete ceremony. Because the knowledge proofs are bound to `H_D`,
the ceremony is run on the definition that will be locked.

The guardian who publishes last has some influence over K. A ceremony procedure
may have every guardian show the id of its commit row before any row is shown;
that round is procedure and leaves no row.

## 9.3 Share transport

A guardian share is wrapped for its recipient under the suite's `transport`
method ([§1.3](01-notation-suites.md)). RSA-OAEP (used by `sv-box-1`) is
dropped ([§5.2](05-roll-credentials.md)). Because share transport is a
mechanism we control, its default is a **hybrid KEM** that needs both a
discrete-log part and a lattice part to fall before a share is exposed — this
protects long-term secrecy against adversary (b)
([chapter 13](13-trust.md)), not only the signatures.

PENDING(share-transport): the concrete hybrid KEM (the discrete-log part per
suite and the lattice KEM) is fixed by the post-quantum and hybrid study.

## 9.4 Offline custody

The guardian tool runs offline. Its inputs and outputs are self-verifying files
(`tally-request`, `tally-response`) carried on removable media. The tool runs
the verifier on a request and refuses unless what it is asked to open is the
readiness base (§9.5), the aggregate of a tally group over the closed canvass
([§10.1](10-tally.md)) or the output of a final shuffle stage
([§10.2](10-tally.md)), and refuses a second, different request for the same
contest or unit. This enforces VVSG 10.2.1-F in software. Shares are wrapped to
hardware tokens.

## 9.5 Readiness and the zero report

**Readiness.** Before opening, each guardian shows that its share is usable.
The **readiness base** is a group element whose discrete logarithm nobody
knows:

```
A = h2g( H("ready-base", H_K) )
```

([§1.6](01-notation-suites.md)). Guardian i publishes

```
readiness = [i, factor, proof, signature]
```

with `factor = F = A^{sᵢ}` for its share `sᵢ` and `proof = [c, v]`. The
verifier recomputes `U = g^v · Yᵢ^c` and `V = A^v · F^c` and requires
`c = h2s("ready", H_K, i, Yᵢ, A, F, [U, V])`
([§3.3](03-context-hashing.md#33-per-proof-hash-inputs)). The proof shows that
the guardian holds the exponent of `Yᵢ`, and the ceremony record shows that
any k such exponents recombine to the key. The base is derived by hashing and
not from a known nonce, because for a base `g^r` with public r anyone could
compute `Yᵢ^r` without holding a share. Readiness rows from k or more
guardians show that a quorum able to open the tally exists.

**Zero report.** The canvass quorum signs

```
zero-report = [size, root, signatures]
```

stating that the first `size` entries of the log, with Merkle root `root`,
hold no ballot. A verifier checks both (`report.zero`). It is the counterpart
of the zero tape printed before a polling place opens.

Both are additive, skippable rows. The destruction of the shares after
`archiveUntil` is recorded by a signed statement of each guardian kept with the
office's archive; it is outside the record this specification verifies.
