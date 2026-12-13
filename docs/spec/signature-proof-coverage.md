# Signature verification proofs

The target is the byte-level verdict of `SafeVote.Sig.verify` at revision `b9cb3f606bd5ba8396683e0351cfed2da9f1ef2487eb993d4b14377b16431218`. A proof must cover arbitrary public-key, message, signature and context bytes for each procedure below. A 256-byte context, a validly encoded zero scalar and a trailing byte each have a specified outcome. This matters when two clients verify the same election record. [Pinned dispatcher](https://github.com/SafeVote/safevote/blob/b9cb3f606bd5ba8396683e0351cfed2da9f1ef2487eb993d4b14377b16431218/SafeVote/Sig.lean) · [Work register](../open-work.md#sig-04)

## Scope and replay

The [verdict table](#from-the-signed-bytes-to-the-verdict) maps the registered
procedures to their final proofs at [`787cc8ca`](https://github.com/SafeVote/safevote/commit/787cc8ca45e1de1d0b76a86e4df7bcc4c844f37ba400ac49ccdc80bbf303987d).
The dispatcher and scheme registry match the pinned revision. The
[compiler substitutions](#compiler-substitutions-in-signature-verification)
have separate equality proofs.

All the named verdicts use Lean [4.36.0](../../lean-toolchain) with at most
`propext`, `Classical.choice` and `Quot.sound`. They have no outstanding
hypotheses that a digest or arithmetic operation agrees with its specification.
SHA-256 uses the [vendored lean4-hash revision and local proof change](../../third_party/README.md)
based on `ab7eda433f0390fde7aa240189761540c9744c79`. The curve and composite
proofs additionally use [Mathlib and its pinned dependencies](../../proofs/p384/lake-manifest.json)
at `fc4f59e577feb1a4956671bc04ac18aaaf8cd842`.

| Gate | Coverage |
| --- | --- |
| `make proofs verifier-inventory` | Rebuild the application library, replay it in a fresh Lean kernel, check axioms and compare the shipping module inventory. |
| `make independent-kernel` | [Nanoda](../independent-kernel.md) checks the public SafeVote theorem roots and their dependencies, including the standalone ML-DSA and SLH-DSA verdicts. |
| `make curve-proof` | [Check.lean](../../proofs/p384/Check.lean) pins the curve and composite verdicts to their actual public entry points, checks their transitive axioms and runs a separate fresh Lean replay. |

All three gates passed on macOS arm64 at `787cc8ca`. The axiom audit
covered 21,526 SafeVote declarations. Nanoda checked 5,488 roots and
35,300 declarations including dependencies. The separate curve gate
checked all nine pinned results and replayed the package in a fresh kernel.
With [30 additional required names](../../scripts/export-proofs.lean) at
`c83bfe45`, the independent replay passed again on the same theorem set.

The proof target is the decision on byte strings. The specifications are
human transcriptions of the cited procedures. Their review, signature
unforgeability, safe key custody, compiler correctness and device timing
are distinct questions.

## Canonical DER

The DER check is complete. The [grammar](../../SafeVote/Sig/DerGrammar.lean) describes a sequence of two nonnegative integers by concatenating byte strings. It has no dependency on a parser verdict. Its integer interpretation uses the same big-endian numerical value as the reader. [DerNumber](../../SafeVote/Sig/DerNumber.lean) connects that operation to the existing fixed-width reconstruction theorem. The proofs use the standard Lean kernel axioms listed in the [replay guide](../independent-kernel.md) and require no arithmetic or cryptographic hypotheses.

| Question | Evidence |
| --- | --- |
| Can a nested field consume bytes belonging to the next one? | [`length_iff`](../../SafeVote/Sig/DerLength.lean), [`value_iff` and `integer_iff`](../../SafeVote/Sig/DerDecode.lean) recover exactly the header, value and untouched suffix. |
| Which pairs does the decoder accept? | [`decode_iff`](../../SafeVote/Sig/DerDecode.lean) proves both directions for arbitrary bytes. [`refuse_iff`](../../SafeVote/Sig/DerCanonical.lean) characterizes every rejection. |
| Could a pair be encoded two ways? | [`decode_unique`](../../SafeVote/Sig/DerCanonical.lean) forces equal input bytes for equal decoded pairs. This says nothing about two different pairs signing the same message. |
| How do callers use it? | [`ecdsaDer_iff` and `compositeDer_iff`](../../SafeVote/Sig/DerDispatch.lean) characterize the two public branches, including context and message slicing. They retain the executable key, representative and primitive checks. |

Run `make sig-test` for the [25 boundary cases](../../tests/Der.lean) and existing signature vectors. Run `make proofs` and `make independent-kernel` to replay the universal results.

## Encoding and verification equations

These intermediate theorems separate the encoding checks from the group and digest calculations. The [verdicts](#from-the-signed-bytes-to-the-verdict) combine them for each named procedure.

| Completed check | What Lean establishes | How the result is used |
| --- | --- | --- |
| [Fixed ECDSA](../../SafeVote/Sig/FixedDispatch.lean) | `decodePoint_iff` and `decodeFixed_iff` require the uncompressed key prefix, padded coordinates and padded scalar pair. `ecdsaFixed_iff` connects those bytes and the empty context to the curve check. | See the group equation below. |
| [Modular inverse](../../SafeVote/Sig/InverseProof.lean) | `inverse_some` gives the reduced inverse equation. `inverse_complete` proves the loop budget suffices for all coprime inputs in range. [`inverse_iff`](../../SafeVote/Sig/VerifyEquation.lean) characterizes the exact returned value. | None. The proof works for composite moduli too. |
| [ECDSA equation](../../SafeVote/Sig/VerifyEquation.lean) | `verify_equation_iff` covers the coordinate and scalar bounds, curve equation, leftmost digest bits, inverse, finite result and final x-coordinate test. | [equation_iff](../../proofs/p384/CurveProof/Equation.lean) discharges the group calculation for the [three named domains](../../proofs/p384/CurveProof/Domains.lean). Digest bytes are inputs. |
| [Ed25519 bytes](../../SafeVote/Sig/EdEncoding.lean) | `toInt_eq_littleEndian`, `toInt_lt` and `toInt_injective_of_size` establish the integer value, its bound and fixed-width uniqueness. [`decode_fields` and `decode_bytes_unique`](../../SafeVote/Sig/EdDispatch.lean) recover the y coordinate and x parity and prove that they identify one accepted encoding. | None. [Both decoder directions](../../proofs/p384/CurveProof/EdDecode.lean) hold for the affine group. |
| [Ed25519 verification](../../SafeVote/Sig/EdDispatch.lean) | `dispatch_iff` covers the empty context, exact key and signature widths, both small-order checks, scalar bound, challenge input and uncofactored equation. | None for the specified verdict. The [group proof](#ed25519-group-calculation) covers both points and the [SHA-512 challenge](#digest-and-stream-equivalence). |
| [Fixed composites](../../SafeVote/Sig/FixedComposite.lean) | `verify_composite_iff` and `verify_compositeSlhDsa_iff` specify the two- and three-part splits, field widths, contexts and required component verdicts. | [Composite and election-lock verdicts](#from-the-signed-bytes-to-the-verdict) |
| [Message construction](../../SafeVote/Sig/Representative.lean) | `wire_eq`, `length_exact` and `checked_eq` fix the prefix, label, one-byte length, context and choice of prehash for the five instances below. `election_lock_iff` applies the three-part rule to the actual signed record context. | [ML-DSA](#ml-dsa-verification) and [SLH-DSA](#slh-dsa-verification) check the prescribed bytes. |

## ECDSA group calculation

For both encodings of all three curves, the [separate Mathlib package](../../proofs/p384/README.md#ecdsa-verdicts)
connects the verification loop to a sum of two scalar multiples in the
affine group. The reference equation takes the scalar inverse in the prime
field and checks the x coordinate of a finite sum. Both halves of the
nonzero scalar range are included. The [kernel gate](../../proofs/p384/Check.lean)
pins each verdict to the executable entry point and permits only the three
standard kernel axioms. Run `make curve-proof-cache` once, then `make curve-proof`.

## Ed25519 group calculation

[`CurveProof.Ed.verdict`](../../proofs/p384/CurveProof/EdVerdict.lean) characterizes
both answers of `Sig.verify .ed25519` for arbitrary input bytes. The context
must be empty. The 32-byte key and the first half of the 64-byte signature
must encode affine points A and R. SafeVote rejects either point if eight
times that point is the identity. This permits mixed-order points. The
proof works over the full group.

The second half encodes S in little-endian order. Acceptance requires
S < L and `[S]B = R + [k]A`. The challenge k is the little-endian value
of SHA-512 over the original R bytes, key and message, reduced modulo L.
The [base point has order L](../../proofs/p384/CurveProof/EdVerdict.lean).
The challenge uses the [SHA-512 reference](#digest-and-stream-equivalence).
The [proof guide](../../proofs/p384/README.md#ed25519-verdict)
links the arithmetic lemmas. The same kernel gate checks the verdict and
base order with the three standard axioms.

## From the signed bytes to the verdict

For an election lock, [`lock_accepts_iff` and `lock_refuses_iff`](../../SafeVote/Sig/LockVerdict.lean)
describe the actual decision of `Format2.ElectionLock.signatureOK`. The three
components receive the same message representative, including the election
lock context. The key splits into 1,952, 97 and 48 bytes. The signature splits
into 3,309, 96 and 16,224 bytes. Acceptance requires all three conditions
below. Failure of any one is enough to refuse the signature.

At `787cc8ca` the final theorems establish both directions for every input.
Each verifier returns true exactly when the corresponding reference accepts
and false exactly when it refuses. [Verdict](../../SafeVote/Sig/NamedEcdsa.lean)
packages these two statements for the curve proofs. The reference procedures
are proof dependencies. Applications continue to call the same verifier.

| Procedure | Public result | Reference calculation |
| --- | --- | --- |
| Ed25519 | [`CurveProof.Ed.verdict`](../../proofs/p384/CurveProof/EdVerdict.lean) | [Affine group equation](#ed25519-group-calculation) with the two small-order filters and SHA-512. |
| ECDSA, fixed and DER | [`CurveProof.p256_sha256`, `p384_sha384`, `p521_sha512`](../../proofs/p384/CurveProof/Named.lean) | [Group equation](#ecdsa-group-calculation) over the respective prime fields with the [reference digests](#digest-and-stream-equivalence). |
| ML-DSA-44, -65, -87 | [`MlSpec.verify_iff` and `refuse_iff`](../../SafeVote/Sig/MlVerdict.lean) | [`MlSpec.Accepts`](#ml-dsa-verification) checks the byte fields, bounded sampling, arithmetic and challenge. |
| SLH-DSA-SHA2-128s, -192s, -256s | [`SlhSpec.verify_iff` and `refuse_iff`](../../SafeVote/Sig/SlhVerdict.lean) | [`SlhSpec.Accepts`](#slh-dsa-verification) reconstructs the last layer's root and compares it to the public key. |
| Five composites, fixed and DER | [`CurveProof.Composite.verdict`](../../proofs/p384/CurveProof/Composite.lean) | The [byte split](../../SafeVote/Sig/CompositeVerdict.lean) must yield ML-DSA and ECDSA signatures satisfying both reference checks on the same representative. The algorithm selects the ML-DSA parameters and label, prehash, curve and ECDSA digest. |
| Three-part election lock | [`CurveProof.Composite.lock_verdict`](../../proofs/p384/CurveProof/Composite.lean) | The [lock rule](#composite-procedures) requires ML-DSA-65, fixed P-384 and SLH-DSA-SHA2-192s. SHA-512 supplies the prehash and SHA-384 supplies the ECDSA digest. |

## Digest and stream equivalence

The proofs compare the shipped Lean functions with mathematical specifications
for every byte array. Reading the specifications against the published standards
is a human review step. The statements concern functional equality. They give
no bound on collision probability, running time or information leakage.

### SHA-2

[SHA-256](../../SafeVote/Sig/Sha256Spec.lean) uses the vendored
[`Hash.Sha256.sha256_spec`](../../third_party/lean4-hash/Hash/Sha256/Api.lean)
to reach the [bit-string definition](../../third_party/lean4-hash/Hash/Sha256/Spec.lean).
For [SHA-384 and SHA-512](../../SafeVote/Sig/Sha512Spec.lean),
`sha384_eq` and `sha512_eq` cover the whole message. The [padding](../../SafeVote/Sig/Sha512PadSpec.lean)
rounds up to a complete block. Eight input bytes form a [big-endian word](../../SafeVote/Sig/Sha512Word.lean).
The [schedule](../../SafeVote/Sig/Sha512Schedule.lean) uses prior words by
index. Each [round](../../SafeVote/Sig/Sha512Round.lean) updates eight
64-bit vectors. The [output](../../SafeVote/Sig/Sha512Output.lean) emits
six words for SHA-384 and eight for SHA-512, starting from their distinct
[initial states](../../SafeVote/Sig/Sha512Initial.lean).

[Integer bounds](../../SafeVote/Sig/Sha512Constants.lean) check the fractional
bits of the prime cube roots for the round constants and the square roots
for initialization. The [SHA-256 constants](../../SafeVote/Sig/Sha256Constants.lean)
match the high halves of the corresponding SHA-512 words. [FIPS 180-4](https://csrc.nist.gov/pubs/fips/180-4/upd1/final)
specifies messages shorter than 2⁶⁴ bits for SHA-256 and 2¹²⁸ bits for
SHA-384 and SHA-512. Beyond those limits the equality describes the two
Lean functions only.

The [named verdicts](../../proofs/p384/CurveProof/Named.lean) use these
digests for both signature encodings. The [composite proof](../../proofs/p384/CurveProof/Composite.lean)
selects the prehash and ECDSA digest separately. For example, ML-DSA-65
with P-256 uses SHA-512 on the message and SHA-256 on the representative.

### SHAKE

[`shake128_eq` and `shake256_eq`](../../SafeVote/Sig/KeccakSpec.lean)
cover every input and requested byte count under [FIPS 202 §6.2](https://csrc.nist.gov/pubs/fips/202/final).
The reference arranges the state as 25 lanes. It [absorbs](../../SafeVote/Sig/KeccakInput.lean)
168 or 136 bytes per block, including the [one-byte padding case](../../SafeVote/Sig/KeccakPadding.lean).
[`permute_eq`](../../SafeVote/Sig/KeccakRound.lean) checks all 24 rounds.
For byte n, [`squeeze_view`](../../SafeVote/Sig/KeccakOutput.lean) identifies the
block by division and the position by remainder. It proves that the next
read starts exactly where this one ended, even at a block boundary.

[`MlShake.coefficientDraw_eq`](../../SafeVote/Sig/MlShake.lean) shows that a
draw at n passes bytes n, n+1 and n+2 to `CoeffFromThreeBytes` and resumes
at n+3 whether that candidate is accepted or discarded. The [sampler proof](#ml-dsa-verification) follows those
bytes through coefficient rejection and the draw limit.
The incremental **input** API for tally fingerprints has separate tests.

Run `make proofs independent-kernel` for the digest and stream results.
Run `make curve-proof` for the signature verdicts. The latter includes
Mathlib in the proof package only. Both gates check the three standard
axioms. See the [independent replay guide](../independent-kernel.md) for
the scope of the Rust checker.

## ML-DSA verification

At `313dd78d`, [`MlSpec.verify_iff` and `MlSpec.refuse_iff`](../../SafeVote/Sig/MlVerdict.lean)
connect both answers of the dispatcher to `MlSpec.Accepts` for every input
and all [three parameter sets](../../SafeVote/Sig/MlDispatch.lean). These
are the steps of [FIPS 204](https://csrc.nist.gov/pubs/fips/204/final)
checked against separate specifications. The pure-mode prefix uses a one-byte
context length, including 0 and 255. SafeVote returns false above 255 bytes,
including the 256-byte case where Algorithm 3 reports an error.

| Step | Checked result |
| --- | --- |
| Read the key and response | [`pkDecode_eq` and `sigDecode_eq`](../../SafeVote/Sig/MlUnpack.lean) recover each coefficient from a contiguous field. [`bits_eq`](../../SafeVote/Sig/MlBytes.lean) numbers each byte’s bits from the least significant. [`bitsToInteger_eq`](../../SafeVote/Sig/MlBitValue.lean) gives the sum with powers of two as weights. |
| Sample a matrix entry | [`coefficient_eq`](../../SafeVote/Sig/MlCoefficient.lean) takes the low 23 bits of three little-endian bytes and rejects values at least 8,380,417. [`sample_eq`](../../SafeVote/Sig/MlPoly.lean) selects the first 256 accepted coefficients from 298 draws or returns failure. [`expand_eq`](../../SafeVote/Sig/MlMatrix.lean) appends column then row to the seed and propagates any failed entry. |
| Sample the challenge polynomial | [`candidate_spec` and `ball_eq`](../../SafeVote/Sig/MlBall.lean) use the first eight SHAKE256 bytes for signs. For each position i, take the first byte at most i in the next 122 bytes. This allows the initial draw and 121 retries. If they all fail, the signature is refused. Success resumes immediately after the chosen byte. |
| Bound the response | [`norm_eq`](../../SafeVote/Sig/MlVerdict.lean) gives the distance from zero modulo q. The comparison with γ₁ − β is strict for every coefficient. |
| Recover the high bits | [`decompose_eq` and `useHint_eq`](../../SafeVote/Sig/MlDecompose.lean) match rounding to the nearest bin, including midpoint ties and the wrap at q. The hint can move the high part by one bin in either direction. |
| Check transform constants | [`zeta_eq` and `zeta_order`](../../SafeVote/Sig/MlZetas.lean) give all 255 used entries as powers of 1753 with bit-reversed indices. The root has exact order 512. |
| Decode the sparse hint | [`hint_eq`, `hint_accepts_iff` and `hintRow_output`](../../SafeVote/Sig/MlHint.lean) require nondecreasing ends within budget, strictly increasing positions in each row and zero padding. [`hint_width`](../../SafeVote/Sig/MlUnpack.lean) proves the signature leaves exactly ω + k bytes for this check. |
| Reconstruct the polynomial vector | [`challenge_eq`](../../SafeVote/Sig/MlVerdict.lean) combines the [forward stages](../../SafeVote/Sig/MlForward.lean), [modular dot products, scaling and subtraction](../../SafeVote/Sig/MlProduct.lean) and [inverse stages](../../SafeVote/Sig/MlInverse.lean). The inverse proof carries the coefficient bounds through every stage and checks that 256 times its scale is one modulo q. |
| Pack the challenge input | [`w1Encode_eq`](../../SafeVote/Sig/MlPack.lean) packs 256 coefficients per row, low bit first. ML-DSA-44 uses six bits each, -65 and -87 use four. [`bitsToBytes_eq`](../../SafeVote/Sig/MlPackBytes.lean) gives the weighted sum for each output byte. |

The [response and key](../../SafeVote/Sig/MlUnpack.lean) and [sampled challenge](../../SafeVote/Sig/MlBall.lean)
supply 256 coefficients per transform. [`expand_shape`](../../SafeVote/Sig/MlMatrix.lean)
establishes the dimensions of every successful matrix expansion. The transform
proofs compare the code to Algorithms 41 and 42, including the order of
the roots and the modular butterflies. A separate algebraic derivation
of the transform from polynomial evaluation lies outside this verdict.

## SLH-DSA verification

[`SlhSpec.Accepts`](../../SafeVote/Sig/SlhVerdict.lean) describes the pure-mode
procedure in [FIPS 205, Algorithms 20 and 24](https://nvlpubs.nist.gov/nistpubs/FIPS/NIST.FIPS.205.pdf).
It covers every context through 255 bytes and rejects longer inputs.
`parameter_table` checks the three Table 2 rows. The [layout proof](../../SafeVote/Sig/SlhDispatch.lean)
fixes the key and signature sizes and partitions the digest into the FORS
message and [big-endian tree and leaf indices](../../SafeVote/Sig/SlhIndex.lean).

1. [`h_msg_eq`](../../SafeVote/Sig/SlhHash.lean) reconstructs the message digest using the reference SHA-2 digests and MGF1. Each counter uses four [big-endian bytes](../../SafeVote/Sig/SlhBytes.lean). The leaf, node and root hashes fix the seed padding, address fields and truncation.
2. [`base_2b_eq`](../../SafeVote/Sig/SlhDigits.lean) extracts each digit by its bit position. [`fors_eq`](../../SafeVote/Sig/SlhFors.lean) selects the leaves, orders the siblings along each authentication path and hashes the roots together.
3. [`wots_eq`](../../SafeVote/Sig/SlhWots.lean) reconstructs the chain endpoints from the message digits and aligned checksum. [`xmss_eq`](../../SafeVote/Sig/SlhXmss.lean) follows the authentication path above that key. [`tree_iff`](../../SafeVote/Sig/SlhTree.lean) identifies the signature slice, tree number and leaf for each layer, then checks equality with the public root.

[Field equations](../../SafeVote/Sig/SlhFields.lean) cover the eight address setters
and two getters. [Compression](../../SafeVote/Sig/SlhAddress.lean) retains 22 bytes.
Expansion recovers the 32-byte address when its unused high bytes are zero.
The [bounds](../../SafeVote/Sig/SlhAddressBounds.lean) and [traversal proofs](../../SafeVote/Sig/SlhAddressTraversal.lean)
follow those conditions through the full trees.

## Compiler substitutions in signature verification

Lean uses the following function equalities, registered with `@[csimp]`, to compile the public verifier. Each proof compares two computations in SafeVote. SIG-05 measures their effect on whole-signature verification time. [SIG-05 acceptance criteria](../open-work.md#sig-05)

| Verification step | Equality proved in Lean |
| --- | --- |
| ECDSA point doubling | For any curve with `a + 3 = p`, `Curve.doubleMinusThree_eq` proves that factoring the slope numerator as `3(X − Z)(X + Z)` and reusing the squared denominator term returns exactly the same three projective coordinates for every input. `Curve.signatureCombination_eq` gives the same double-scalar result for every curve, scalar pair and input point. Verification selects the doubling formula once from the public curve parameters. [ECDSA](../../SafeVote/Sig/Ecdsa.lean) |
| SLH-DSA public seed | `finish_prepare` proves that hashing any suffix with a prepared prefix gives the SHA-256 bytes of their concatenation, including the final padding. The implementation compresses a 64-byte prefix once. `withF_eq_withPreparedF` lifts this equality to every call of the SLH-DSA leaf and chain function `F`, for every seed, address and payload. [SHA-256 prefix](../../SafeVote/Sig/Sha256Prefix.lean) · [SLH-DSA](../../SafeVote/Sig/SlhDsa.lean) |
| ML-DSA matrix expansion and multiplication | `coefficientDraw_eq` proves that reading three bytes directly from any SHAKE sponge returns the same optional coefficient and next sponge state as squeezing a three-byte buffer, including when a draw crosses a permutation boundary. `addProductNTT_eq` proves that one coefficient pass gives the same 256-entry array as multiplying and then adding in the number-theoretic transform domain. [ML-DSA](../../SafeVote/Sig/MlDsa.lean) |

The following sections preserve the original acceptance criteria for each procedure.

## Primitive procedures

| Procedure and pinned instances | Required equivalence |
| --- | --- |
| **DER signature decoder** · `Ecdsa.decodeDer` | For all byte strings and natural numbers `r,s`, the decoder returns that pair iff the whole input is the canonical SEQUENCE of their two minimal nonnegative INTEGER encodings. Prove that any two accepted encodings of that pair coincide. Cover definite short and long lengths, required sign padding, minimal integers, truncation and trailing data. Zero has a DER encoding and later fails the ECDSA range check. [X.690 §§8.1, 8.3, 10.1 (2021)](https://www.itu.int/rec/T-REC-X.690-202102-I/en) · [RFC 3279 §2.2.3](https://www.rfc-editor.org/rfc/rfc3279#section-2.2.3) |
| **Ed25519** · pure Ed25519, 32-byte key, 64-byte signature, empty context | Decode both A and R canonically, require S < L, reject points for which multiplication by eight gives the identity, and compare the uncofactored group equation using the SHA-512 challenge reduced modulo L. The reference must retain SafeVote's small-order checks on both points. Account for mixed-order points as well as prime-order points. [RFC 8032 §§5.1.3, 5.1.7 and 6](https://www.rfc-editor.org/rfc/rfc8032#section-5.1.7) · [SafeVote's Ed25519 profile](../../SafeVote/Sig/Ed25519.lean) |
| **ECDSA** · P-256/SHA-256, P-384/SHA-384, P-521/SHA-512, each with fixed-width and DER signatures | Use the named curve constants and the validated uncompressed SEC 1 key (65, 97 or 133 bytes). The fixed signature is two unsigned big-endian scalars (64, 96 or 132 bytes total). The DER entry uses the grammar above. Both standalone entries require an empty context. Prove the scalar range checks, digest-to-integer step, inversion, projective double-scalar calculation, infinity refusal and final x-coordinate comparison against the reference, including both low and high valid s. [FIPS 186-5 §6.4.2](https://csrc.nist.gov/pubs/fips/186-5/final) · [SP 800-186](https://csrc.nist.gov/pubs/sp/800/186/final) · [SEC 1 v2 §2.3.4](https://www.secg.org/sec1-v2.pdf) |
| **ML-DSA** · ML-DSA-44, -65 and -87, pure mode | Prove equivalence to Algorithms 3 and 8 with each named parameter set. Include exact public-key and signature sizes, message/context formatting, signature and hint decoding, the strict coefficient bound, NTT arithmetic and challenge recomputation. Apply the Appendix C sampling limits of 121 retries for a rejected draw in `SampleInBall` and 298 iterations for `RejNTTPoly`. Exhaustion returns false. Include contexts of lengths 0, 255 and 256. [FIPS 204 (2024)](https://csrc.nist.gov/pubs/fips/204/final) · [Lean parameters and bounded loops](../../SafeVote/Sig/MlDsa.lean) |
| **SLH-DSA** · SLH-DSA-SHA2-128s, -192s and -256s, pure mode | Prove equivalence to Algorithms 24 and 20 under the Table 2 parameters for each instance. Cover context formatting and its 255-byte maximum, exact key/signature sizes, message digest partition, compressed SHA-2 address construction, FORS public-key recovery, WOTS+ and hypertree reconstruction, and equality with the public root. [FIPS 205 (2024)](https://csrc.nist.gov/pubs/fips/205/final) · [Lean parameter sets](../../SafeVote/Sig/SlhDsa.lean) |

## Composite procedures

For **each row** below prove both registered implementation forms. `Composite.Verify` splits the ML-DSA prefix from the DER ECDSA suffix. `Composite.VerifyFixed` uses SafeVote's fixed-width ECDSA suffix. Pin the algorithm label from RFC 10073 §6 for each row. The composite prehash and the ECDSA message hash have separate roles. [RFC 10073 §§3.3, 4 and 6](https://www.rfc-editor.org/rfc/rfc10073.html#section-3.3) · [Lean algorithm table](../../SafeVote/Sig/Composite.lean)

| ML-DSA | ECDSA curve | Composite prehash | ECDSA hash |
| --- | --- | --- | --- |
| 44 | P-256 | SHA-256 | SHA-256 |
| 65 | P-256 | SHA-512 | SHA-256 |
| 65 | P-384 | SHA-512 | SHA-384 |
| 87 | P-384 | SHA-512 | SHA-384 |
| 87 | P-521 | SHA-512 | SHA-512 |

Acceptance must be equivalent to correct framing **and** acceptance by every specified component on its assigned bytes. Prove equality of the representative built from the RFC prefix, label, one-byte context length, context and prehash. Apply ML-DSA to that representative with the algorithm label as its context, and ECDSA to the same representative. The theorem must account for a failed component at either position, wrong lengths, changed order and application contexts longer than 255 bytes.

The **three-part record scheme** uses fixed ML-DSA-65/P-384 followed by SLH-DSA-SHA2-192s. The SLH part signs the same representative under the ASCII context `mldsa65-p384-slh192s`. Check both directions for the actual three-way key and signature split and all three component verdicts. The reference for this extension is the SafeVote record rule. RFC 10073 supplies the two-part representative. [Record-key verifier and context](../../SafeVote/Format2/ElectionLock.lean) · [Component slicing](../../SafeVote/Sig/Scheme.lean)

## Evidence to close the item

- For each row, link a named Lean theorem that equates the shipping verifier's result with a separately specified reference procedure. A parameterized theorem can cover several rows when its instantiations identify their actual constants, hashes and encodings. Require both acceptance and refusal. A reference that calls back into the operation under review cannot establish correspondence.
- Record the kernel axioms, imported proof versions and any hash or arithmetic premises per theorem. Identify the proofs connecting executable SHA-256/384/512 and SHAKE128/256 to the reference operations, or explicitly mark the resulting equivalence as conditional. Keep a conditional row open while a premise assumes the implementation correspondence that row is meant to establish. A functional-equivalence theorem concerns verification decisions. Unforgeability and implementation side channels have separate evidence requirements. [SHA-2](https://csrc.nist.gov/pubs/fips/180-4/upd1/final) · [SHAKE](https://csrc.nist.gov/pubs/fips/202/final) · [Reusable proof survey](../crypto-reuse.md#signature-checks)
- Replay the named results in the project's clean kernel gate. At the pinned revision, size and dispatch theorems and the composite implications to individual components already exist. Published vectors and differential checks exercise every listed family. [Existing theorem and test inventory](../assurance.md#format-2-signature-verification) · [Vector sources](../../tests/sig/vectors/manifest.json)
