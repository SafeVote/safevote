# 9. Guardians

## 9.1 k of n

The definition sets `authorities.guardians = [n, k]`: n guardians, any k of whom
can open the encrypted totals. Polynomials are degree k − 1; Lagrange weights
are computed for any quorum over the field of order q (q is proven prime and
`q_inverse` exists). `weight`, `weight_sums` and `shareKeys_recombine` become one
interpolation lemma; `sound_total` holds for any k distinct indices.

**Validity.** `2 ≤ k ≤ n`. Each guardian entry carries an affiliation token; the
definition is invalid if any one affiliation holds k or more shares (so no
single affiliation can decrypt alone). First-use default: n = 5, k = 3. The
Swiss trust model (four control components, one honest) is the case n = k = 4.

## 9.2 Ceremony record (G2)

The key-generation ceremony is a replayable sequence of signed rows:

- `ceremony-commit` per guardian i: the coefficient commitments, the transport
  public key, and one knowledge proof over all its coefficients bound to `H_D`,
  n, k and i (ElectionGuard eq. 11). The joint key is `K = ∏ A₀` over guardians;
  guardian i's verification key `Yᵢ` combines the commitments at i.
- `ceremony-share` per ordered pair: the wrapped evaluation from i to j, with a
  signature. Recipient j checks `g^evaluation = ∏ A_m^{j^m}` for each sender,
  sums the evaluations, and confirms `g^share = Yⱼ`.
- `ceremony-final` per guardian: a signature over the hash of the whole guardian
  record. That hash is `ceremonyHash` in `H_K` (§3.2).

The verifier replays the record. `ceremony_complete` states that an accepted
record implies K is the product of the constant commitments and every share key
is consistent. An optional first round of hash commitments prevents the last
guardian steering the key.

## 9.3 Share transport

A guardian share is wrapped for its recipient under the suite's `transport`
method (§1.3). RSA-OAEP (used by `sv-box-1`) is dropped (§5.2). The reference
integer suite uses hashed-ElGamal in the same group; a curve suite uses HPKE
(RFC 9180) on the curve. Because share transport is a mechanism we control, its
default is a **hybrid KEM** that needs both a discrete-log part and a lattice
part to fall before a share is exposed — this protects long-term secrecy against
adversary (b) ([chapter 13](13-trust.md)), not only the signatures.

PENDING(share-transport): the concrete hybrid KEM (the discrete-log part per
suite and the lattice KEM) is fixed by the post-quantum and hybrid study.

## 9.4 Offline custody (G3)

The guardian tool runs offline. Its inputs and outputs are self-verifying files
(`tally-request`, `tally-response`) carried on removable media. The tool runs
the verifier on a request and refuses unless it is the canvass-close aggregate or
a final shuffle stage, enforcing VVSG 10.2.1-F in software. Shares are wrapped to
hardware tokens.

## 9.5 Readiness and zero report (G4)

Before opening, each guardian publishes a `readiness` row: a partial decryption
of a known test ciphertext with its share proof, showing the shares are usable.
The decrypted tally of the empty box is recorded as a `zero-report` row. After
`archiveUntil`, guardians sign destruction statements. These are additive rows;
a verifier checks the readiness proofs the way it checks share proofs
([chapter 10](10-tally.md)).
