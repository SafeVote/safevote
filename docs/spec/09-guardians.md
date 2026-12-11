# 9. Guardians

## 9.1 k of n

All n guardians take part in setting up the election. Any k of them can
then open the encrypted totals. In a three-of-four election, for example,
guardians 1, 2 and 4 can finish the count if guardian 3 is unavailable.

The definition's `authorities.guardians` is `[k, entries]`
([§4.4](04-definition-policy.md)). Each entry gives one guardian's
`[index, key, recordKey, affiliation]`. The number of entries is n.
Guardians use polynomials of degree k − 1. The verifier computes Lagrange
weights for the participating indices over the field of group order q.
The proof establishes that q is prime and provides `q_inverse`.

The [test election](../../SafeVote/Format2/TestDefinition.lean) uses two
guardians and requires both. Its [signed ceremony](../../tests/Ceremony.lean)
uses public synthetic secrets. The [larger test vectors](14-test-vectors.md#guardian-ceremonies)
replay two-of-three, three-of-four and three-of-five ceremonies in the
[proved delivery order](../../SafeVote/Format2/CeremonyPairOrder.lean).
A separate [tally check](../../tests/GuardianSubsets.lean) exercises every group of three among four and five guardians.

**Validity** (rule 7 of [§4.6](04-definition-policy.md)). `2 ≤ k ≤ n`; the
indices are 1 to n; no one affiliation holds k or more entries, so no single
affiliation can decrypt alone. k and n are declared by each election and the
format sets no default ([§4.12](04-definition-policy.md)). The Swiss
ordinance's trust model — "one of four control components per group, leaving
open which one it is" may be considered trustworthy (OEV, Annex, 2.9.1.2) — is
the case n = k = 4.

### Membership and guardian indices

The suite determines how to check a received element. The use of that
element determines whether the identity is allowed. For example, both
coordinates of an individual ballot ciphertext must be members and its
first coordinate must differ from the identity. Multiplication of valid
ciphertexts can yield the identity in either coordinate. An empty product
has the identity in both. On a curve the corresponding operation is point
addition. See [the ballot rule](06-ballot.md#63-ciphertexts) and
[the sum path](10-tally.md#101-the-sum-path-in-full).

| Ballot suite | Membership of received bytes | Relation to the checked tally |
| --- | --- | --- |
| `sv2-int4096-sha256` | A 512-byte big-endian integer `a` must satisfy `0 < a < p` and `a^q mod p = 1`. Proof scalars occupy 32 bytes and must be below `q`. [Integer parameters](01-notation-suites.md#sv2-int4096-sha256) | Lean proves the membership predicate equivalent to this power test. The ballot reader checks both elements and rejects first coordinate 1. The tally derives its columns from the admitted ballots. The membership proof for their product allows 1, and share verification checks both aggregate coordinates. [member_iff](../../SafeVote/Profile/Parameters.lean) · [Ballot reader](../../SafeVote/Format2/ContestProof.lean) · [Admitted aggregation](../../SafeVote/Format2/AdmittedPart.lean) · [Suite.product_inGroup](../../SafeVote/Profile/Suite/Encryption.lean) |
| `sv2-p384-sha512` | The draft encodes infinity as 49 zero bytes. A finite point needs a 02/03 prefix, a 48-byte x below p, and a square root of the curve equation with the indicated parity. Scalars occupy 48 bytes and must be below the curve order. The cofactor-one argument uses the published curve order. §13.10 describes an additional order-times-point check. [Curve parameters](01-notation-suites.md#sv2-p384-sha512) · [Trust basis](13-trust.md#1310-which-suites-answer-which-adversary) · [NIST SP 800-186 §3.2.1.4](https://doi.org/10.6028/NIST.SP.800-186) | Lean recognizes the descriptor. The ballot verifier accepts the integer profile only. The P-384 signature verifier consumes uncompressed public keys under a separate encoding. The generic product theorem would require a curve instance of the suite laws. [Suite registry](../../SafeVote/Format2/Suite.lean) · [Definition gate](../../SafeVote/Format2/Definition.lean) · [ECDSA decoder](../../SafeVote/Sig/Ecdsa.lean) |

For interpolation in either suite, the k participating guardian indices must
be **distinct, positive and strictly below the group order**. The wire also
requires increasing order and a position in the declared roster, `1..n`.
Reordering whole index/factor pairs preserves the arithmetic result but fails
the wire check. The integer verifier checks each roster position before
checking the factor proofs. Each decoded index is a UInt64, so it is already
below the integer suite order. `Checked.quorum_indices` supplies the
distinctness and bounds used by `Checked.honest_total`. The latter assumes
a valid aggregate opening and honest factors for the sharing polynomial.
[Sum verifier and proofs](../../SafeVote/Format2/SumShares.lean) ·
[Generic threshold theorem](../../SafeVote/Profile/Suite/Threshold.lean)

The [count-row codec vectors](../../tests/CountRow.lean) distinguish the
largest encodable index from tagged integers at 2⁶⁴ and at the group order.
The [3-of-4 opening](../../tests/SumShares.lean) accepts positions 1, 3 and 4
and an identity aggregate. It refuses duplicate positions, zero, 5 and the
largest UInt64 as `tally.quorum` under both verification and total recovery.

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
transport, 1,665 bytes, generated for this ceremony (§9.3). `proof` is one proof of knowledge of all k coefficients:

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
ceremony-share = [from, to, wrappedDigest, signature]
```

The sender wraps the evaluation `P_from(to)` for the recipient's
`transportPub` (§9.3) and gives the wrapped share to the recipient and to the
ceremony archive. The row carries `wrappedDigest`, the SHA-256 of the wrapped
share, under the sender's signature; the wrapped share itself is not in the
record. The recipient checks the digest, unwraps the share and checks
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

The public record lets anyone check the commitments, directions and signatures.
Checking a private delivery also requires its wrapped bytes and an opener.
The recipient’s final row attests that all its incoming shares passed. A
guardian that receives a bad share does not sign. The sender's
signature on `wrappedDigest` fixes what was sent, so on a complaint the wrapped
share is produced from the archive and compared with the digest. Who was at
fault is then settled by the ceremony's procedure, and that ceremony is
abandoned in either case.

A ceremony that does not reach all n final rows is abandoned and run again
with fresh polynomials. An abandoned ceremony leaves no entry: a log begins
with one complete ceremony. Because the knowledge proofs are bound to `H_D`,
the ceremony is run on the definition that will be locked.

The guardian who publishes last has some influence over K. A ceremony procedure
may have every guardian show the id of its commit row before any row is shown;
that round is procedure and leaves no row.

### Stream the signed ceremony

An auditor with the definition digest can replay the signed commitments, share deliveries and final statements from a pipe. The checker returns the guardian-record digest, the ceremony digest, the joint public key and every guardian’s public share key in roster order.

```sh
.lake/build/bin/safevote verify-ceremony-stream test DEFINITION_DIGEST < ceremony.bin
```

`DEFINITION_DIGEST` is the independently obtained SHA-256 digest of the definition, in hex. The stream begins with the four ASCII bytes `SVCS` and the number of ceremony rows as an unsigned big-endian 32-bit integer. A length-prefixed raw definition follows. Each remaining pair contains a length-prefixed raw log entry and its length-prefixed public body. Every length uses the same four-byte encoding. End the stream immediately after the last body.

For `n` guardians the checker expects `n(n + 1)` pairs. It applies the ordinary profile budget of 256 rows and 256 commitment cells. Each transported field is bounded at 16 MiB. The protocol checks the tighter log-entry and body limits on each row. A missing whole pair takes precedence over row errors, as it does in full ceremony replay. A partial frame or trailing data fails transport validation.

While reading, the checker keeps the parsed definition, commitment column products, bounded lists of 32-byte row IDs and the current row. It checks signatures, proofs and share directions with the same Lean functions as the election verifier. Each accepted guardian final binds the derived public keys to the signed exchange. Verifying the election lock, checkpoint witnesses and ballots requires the corresponding election record. [Streaming verifier](../../SafeVote/Format2/CeremonyStream.lean) · [Key equivalence](../../SafeVote/Format2/CeremonyKeys.lean)

## 9.3 Share transport

One transport serves every suite. Its token is `hpke-mlkem1024-p384`: HPKE
(RFC 9180) in base mode, in the single-shot form of RFC 9180, §6.1, with

| | algorithm | HPKE identifier |
| --- | --- | --- |
| KEM | MLKEM1024-P384, the hybrid of ML-KEM-1024 and ECDH on P-384 | `0x0051` |
| KDF | HKDF-SHA384 | `0x0002` |
| AEAD | AES-256-GCM | `0x0002` |

The KEM is the one draft-ietf-hpke-pq-05 (6 July 2026) defines: a public key
and an encapsulation of 1,665 bytes each and a shared secret of 32 bytes. That
document is not yet an RFC. The IANA registry of HPKE KEM identifiers lists
`0x0051` with a reference to version 04 of the draft, while the text of
version 05 still asks for the value. The token of `sv2` therefore means
exactly the bytes of version 05 and of its test vector A.6 ("MLKEM1024-P384,
HKDF-SHA384, AES-256-GCM"); a later document that changes a byte gets another
token.

```
(encap, ct)   = SealBase(pkR = transportPub of the recipient, info, aad = "", pt)
info          = "sv2/share" ‖ 0x00 ‖ enc([H_D, from, to])
pt            = P_from(to), a scalar of scalarBytes bytes, big-endian
wrapped       = encap ‖ ct                      1,665 + scalarBytes + 16 bytes
wrappedDigest = SHA-256(wrapped)
```

No pre-shared key and no sender authentication mode is used; the sender is
authenticated by its signature on the `ceremony-share` row. A transport key is
generated for one ceremony and used for nothing else. The protocol excludes
RSA-OAEP ([§5.2](05-roll-credentials.md)) and does not build a transport
in the suite group.

**What the transport protects, and what it does not.** The transport keeps a
share from anyone who records the ceremony's traffic or reads its archive, for
as long as either of its two families holds. It does not give the votes
long-term secrecy. Under the ciphertext type `dl` the decryption key is the
discrete logarithm of the joint key K, and K is public: an adversary for whom
discrete logarithms are easy computes the key from K and needs no share
([§13.4](13-trust.md#134-what-a-published-ballot-discloses)). The hybrid
transport makes sure that the transport is never the weakest point. That
matters under classical erosion, where a transport on a smaller group than the
suite's would be the first thing to fall, and for any later ciphertext type
whose secrecy does not rest on discrete logarithms.

The [recipient check](../../SafeVote/Format2/OpenedShare.lean) verifies the
signed digest and packet length, supplies the recipient key, `info`, empty
associated data and packet to an opener, then checks the returned scalar
against the sender's commitments. The [batch test](../../tests/RecipientShares.lean)
covers all three incoming shares for guardian 2 in the four-guardian example.
The [test final check](../../SafeVote/Format2/RecipientFinal.lean) replays the
public commitments and deliveries, checks the reviewed record digest, and
matches the incoming statement IDs to the private batch. The supplied combined
scalar must reproduce this guardian’s derived public key. The output is the unsigned statement. The batch fixtures use public evaluations.

A separate [two-recipient rehearsal](../../clients/go/guardiantransport/README.md) holds fresh transport keys in different local processes. Lean verifies each signed commitment, direction, packet length and digest before supplying the opening request. The Go provider parses the ML-KEM-1024 key and P-384 point and opens the ciphertext. Lean checks the result against the sender’s signed polynomial. The same provider opens both Appendix A.6 and a fixed [§14 election-context vector](14-test-vectors.md#guardian-ceremonies) produced by the draft authors’ Rust implementation. All polynomial coefficients and evaluations in this exercise are synthetic. Live guardian devices, durable private-key custody and complaint handling remain outside it.

PENDING(share-transport): compare these vectors with the eventual RFC. A change to the bytes requires a new token.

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
