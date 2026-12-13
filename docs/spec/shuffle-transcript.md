# Integer `tw-rows` shuffle transcript, version 1

This developer-preview draft specifies the bytes a mixer and verifier share for one Format 2 integer shuffle stage. The claim being checked is that one permutation moved whole rows, with an independent ElGamal re-encryption for each ciphertext. This keeps, for example, a write-in mark and its text on the same ballot. [Decision D27](15-decisions.md#d27-the-first-shuffle-type) selects the argument. The [open tally path](10-tally.md#102-the-open-path) defines which ballots enter each stage and who may sign it.

## Public statement

Use the [integer suite](01-notation-suites.md) with modulus `p`, prime subgroup order `q`, generator `g` and the election's checked joint key `K`. `P(x)` is a 512-byte unsigned big-endian group element. Decode only `0 < x < p` with `x^q = 1 mod p`. `Q(x)` is a 32-byte unsigned big-endian scalar with `0 ≤ x < q`. In CBOR both are byte strings. Digests are 32-byte strings. Stage, mixer, indices and counters use shortest-form CBOR unsigned integers. Brackets below are ordered CBOR arrays, encoded by the [Format 2 deterministic codec](02-encoding.md).

Read the election code `code`, closed canvass root `canvassRoot` and unit digest `unit` from the checked election context. `stage` starts at zero. `mixer` is the signing guardian's one-based index. For stage zero compute `input = H("mix-input", code, unit, trackers)` using the unit's counted ballots in log order. Each later `input` is the previous stage's signed row ID. Reconstruct output rows by reading the bodies named by the signed chunk digests in order. Form the input matrix from the counted ballots or the previous output. A matrix encodes as an array of rows, each an array of ciphertexts `[P(a), P(b)]`, in [§10.2 column order](10-tally.md#102-the-open-path). Both matrices must have the same `n × w` shape, with `1 ≤ n ≤ 64`, `w ≥ 1`, and `n × w ≤ 256`.

`H(label, fields...)` is SHA-256 of UTF-8 `sv2/` plus `label`, one zero byte, and the deterministic CBOR encoding of the array of fields. `h2s` interprets all 32 bytes of `H` as an unsigned big-endian integer and reduces modulo `q`. For each `i` from `0` through `n`, derive a public base `h[i]` from `seed = H("mix-generator", code, canvassRoot, unit, stage, mixer, i)`. For attempt `a` from `0` through `15`, concatenate `H("h2g", seed, a, k)` for `k = 0,…,16` in order. Read the 544 bytes as an unsigned big-endian integer `z` and compute `x = (z mod p)^((p−1)/q) mod p`. Retry on the identity. For the first other candidate, require subgroup membership and use `x`. Reject a derived base equal to `g` or a previously derived base. Require a nonidentity joint key in the subgroup. A nonmember fails with `suite.element`. Exhausting the attempts fails with `limits.exceeded`. This uses the [integer readiness candidate and retry rule](../../SafeVote/Format2/ReadyBase.lean) with the mix-specific seed.

```
S = [code, canvassRoot, unit, stage, mixer, input, "tw-rows", P(K),
     [P(h[0]), …, P(h[n])], inputMatrix, outputMatrix]
```

Pass `S` as one CBOR array field in each hash below. The ordered matrices themselves enter the hash. Chunk boundaries belong to the signed transport.

## Proof bytes and challenges

The `proof` byte string in the signed `mix-row` holds exactly one deterministic CBOR value, at most 1,048,576 bytes. Require the following nine fields, their exact lengths, canonical encoding and end of input. Here `P(v[])` and `Q(v[])` mean an array whose members are individually encoded.

```
[P(C[n]), P(D[n]), Q(e), Q(sSum), Q(sProduct), Q(sWeighted),
 Q(sColumn[w]), Q(sLink[n]), Q(sPerm[n])]
```

`C` holds the permutation commitments in input order. `D` holds the chain commitments in output order. For every input row `i`, derive `u[i] = h2s("mix-batch", S, P(C[]), i)`. The verifier reconstructs the commitments below and accepts the proof when `e = h2s("mix", S, P(C[]), P(D[]), T)`. The stage still requires its enclosing signature, input link and chunk checks.

## Reconstructing the commitments

Write `(A[i,j], B[i,j])` for input ciphertext `i,j` and `(A′[i,j], B′[i,j])` for the corresponding position in the output. Each product `∏ᵢ` runs over rows `0,…,n−1`. Element arithmetic is in the subgroup modulo `p`. Exponent arithmetic is modulo `q`. Division denotes group inversion and multiplication. Set `D[-1] = h[0]`.

```
L = (∏ᵢ C[i]) / (∏ᵢ h[i+1])
M = D[n-1] / h[0]^(∏ᵢ u[i] mod q)
N = ∏ᵢ C[i]^u[i]

t1 = L^e × g^sSum
t2 = M^e × g^sProduct
t3 = N^e × g^sWeighted × ∏ᵢ h[i+1]^sPerm[i]
for each column j:
  t4a[j] = (∏ᵢ A[i,j]^u[i])^e × g^sColumn[j] × ∏ᵢ A′[i,j]^sPerm[i]
  t4b[j] = (∏ᵢ B[i,j]^u[i])^e × K^sColumn[j] × ∏ᵢ B′[i,j]^sPerm[i]
for each row i:
  tLink[i] = D[i]^e × D[i-1]^sPerm[i] × g^sLink[i]
T = [P(t1), P(t2), P(t3), [[P(t4a[j]), P(t4b[j])] for j in column order],
     P(tLink[])]
```

For the prover's sign convention, let output row `i` re-encrypt input row `π[i]` using nonce `r[i,j]` in column `j`. Responses have the form `mask − e × witness mod q`. The witness for `sPerm[i]` is `u[π[i]]`. The column witness is `−∑ᵢ r[i,j] × u[π[i]]`. The common `sPerm` vector links all columns to the same permutation.

## Reproducing the transcript

Run `make signed-ballot-test drivers="ShuffleCommitments ShuffleTranscript"` after building the core. The [native driver](../../tests/ShuffleTranscript.lean) also requests a fresh `--shuffle-chain` from the [ceremony generator](../../tests/generate-ceremony.ts). This second fixture uses the actual ceremony key and election code, the ordered tracker digest and two linked stages. Each mixer signs its own proof and ordered chunks. A second signed version of stage one carries the stage-zero proof over the same output chunks. Its signatures authenticate and challenge verification fails.

The [independent vector generator](../../tests/shuffle-transcript-vector.ts) emits three two-column rows in the order of input indices `2, 0, 1` at stage `0`, mixer `1`, with `K = g^19`. It uses test-only deterministic coins and a stand-in prior-input digest of 32 bytes `0x04`. It reconstructs every commitment using the [research equations](../../engine/shuffle.ts) before emitting the proof.

| Known answer | Value |
| --- | --- |
| Proof byte length | `3504` |
| SHA-256 of proof bytes | `cb07f009ac8425e2b51ed80b29ccced196130b17c93b6c2ad0fe224b33fb93b6` |
| Final challenge `Q(e)`, hex | `a5b2e5b9bb206c4b2edb412c5e3e3c962991a624c5aa2c7fac75c6528e325df8` |

The underlying permutation argument and its assumptions appear in Terelius and Wikström, pp. 105–107. Haenni, Locher, Koenig and Dubuis give implementer pseudocode for the shuffle transcript and its verification in Algorithms 4.3–4.6, pp. 12–14 of their manuscript. SafeVote specifies its own row widening, byte encoding, domains and challenge derivation above. [Terelius and Wikström, *Proofs of Restricted Shuffles*](https://www.csc.kth.se/~dog/research/papers/TW10Conf.pdf#page=7) · [Haenni et al., *Pseudo-Code Algorithms for Verifiable Re-Encryption Mix-Nets*](https://fc17.ifca.ai/voting/papers/voting17_HLKD17.pdf#page=12)

## What extraction proves

A verifier sees one public proof. An extractor is a mathematical argument about what a prover could answer under different challenges. The Lean theorems separate the equations recovered from two answers from the matrix argument that combines many such pairs. The [machine-checked analysis by Haines, Goré and Tiwari](https://www.usenix.org/system/files/usenixsecurity23-haines.pdf#page=11) discusses why a conflicting commitment opening is a possible outcome of extraction.

1. **Recover the coefficients.** Fix the public statement, batch, permutation commitments and chain points. A fork consists of two sets of responses that reconstruct the same announcements for distinct final challenges. Divide each response difference by the challenge difference in the order fixed by the minus sign above. The [aggregate and chain lemmas](../../SafeVote/Format2/ShuffleRepresentation.lean) check the corresponding openings. The [column lemma](../../SafeVote/Format2/ShuffleExtraction.lean) treats the two ciphertext coordinates with the same response coefficients.
2. **Isolate the rows.** In [the matrix argument](../../SafeVote/Format2/ShuffleSoundness.lean), the columns of `U` are batch vectors and the columns of `V` are the corresponding extracted row coefficients. All equations refer to the same permutation commitments. Given a right inverse `R` with `U R = I`, form `M = V R`. The [matrix law](../../SafeVote/Format2/ShuffleMatrix.lean) proves composition by multi-exponentiation over the actual scalar field.
3. **Determine the permutation.** The [two openings of the weighted commitments](../../SafeVote/Format2/ShuffleWeights.lean) give row sums of one and agreement with the sampled responses unless the computed openings conflict. The [chain and endpoint](../../SafeVote/Format2/ShuffleProduct.lean) give equal products on those samples unless they exhibit a binding collision. The theorem explicitly excludes a missed identity test, where the products agree on every sample and disagree on some other vector. With these hypotheses, [product preservation](../../SafeVote/Format2/ShufflePermutation.lean) forces a coordinate permutation. Testing only Boolean vectors would miss [this three-row counterexample](../../tests/ShufflePermutation.lean).
4. **Recover the ciphertexts.** The same matrix selects the input row for every output column. The [column equations](../../SafeVote/Format2/ShuffleStage.lean) supply a single mask for both coordinates of each cell. [Reencryption](../../SafeVote/Format2/ShuffleRefresh.lean) recovers the exact output bytes. Given certified keys, encrypted inputs and truthful threshold openings, [whole-row opening](../../SafeVote/Format2/ShuffleOpening.lean) preserves the multiset of ballots through any number of correct stages.

The matrix theorem takes the extracted equations as hypotheses. It does not construct a family of forks from one Fiat–Shamir proof or bound the likelihood of a missed test or binding collision. Registration requires an explicit soundness budget and assumptions under [SHUFFLE-01](../open-work.md#shuffle-01). The [combined integer preview](10-tally.md#combined-integer-preview) derives each unit from a closed election. [The contribution proof](../../SafeVote/Format2/OpenTallySound.lean) uses the permutation and reencryption relation for each stage of that unit. The [50,000-row integer trial](../measurements/integer-shuffle-c3205e28/README.md#generator-comparison-result) and [two-row P-384 swap](../measurements/curve-shuffle/README.md#recorded-results) close [SHUFFLE-04](../open-work.md#shuffle-04). The integer generator now uses a fixed addition chain for the subgroup check. [generatorAt_eq](../../SafeVote/Format2/ShuffleTranscript.lean) proves equality with the original result for every context and index.
