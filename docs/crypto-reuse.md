# Reuse proofs before writing primitives

Keep the normal Lean build small. Before implementing a primitive, identify the exact statement we need, look for an existing proof, then decide whether the dependency belongs in a proof package, executable code or an independent test. This survey concerns the [format 2 draft](spec/README.md). Both browser modules link the pinned arithmetic library below.

## 4096-bit modular powers

The public verifier and private ballot worker use the **32-bit HACL* integer API**
for powers modulo the fixed 4096-bit group prime. The [comparison builds](../wasm/README.md#test-the-hacl-power-operation)
use portable Lean arithmetic. Lean defines the reference operation and the voting rules. Choose the backend
per platform and per operation. Require identical bytes and refusals for
the same input. Treat secret arithmetic separately from public verification.

| Project | What it supplies | SafeVote decision |
| --- | --- | --- |
| [HACL*](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/dist/portable-gcc-compatible/Hacl_Bignum4096_32.h) | The exact precomputed 4096-bit modular power with a fixed exponent bound | Use its portable 32-bit interface in Wasm. Compare 32- and 64-bit words on native hosts. |
| [EverCrypt](https://github.com/hacl-star/hacl-star/tree/f557259007db9933442dde10aa995c1b00bd3446/dist/gcc-compatible) | A provider that selects among implementations for supported algorithms | The pinned public headers expose no equivalent general 4096-bit modular power. Evaluate the provider separately if a supported hash or signature becomes a measured bottleneck. |
| [ValeCrypt](https://hacl-star.github.io/HaclValeEverCrypt.html) | Optimized assembly underneath the provider | Keep CPU selection behind a supported API. Assembly cannot serve as the shared browser code. |

The [boundary review](shared-core.md#hacl-context-and-buffer-review)
records which upstream conditions apply and what the adapter still owes.
The Lean correspondence theorem assumes the numerical part of the F* contract.
Neither an upstream proof nor byte agreement establishes end-to-end timing safety.

## P-384 group law

The [proof package](../proofs/p384/README.md) uses [Mathlib v4.36.0 at fc4f59e](https://github.com/leanprover-community/mathlib4/blob/fc4f59e577feb1a4956671bc04ac18aaaf8cd842/Mathlib/AlgebraicGeometry/EllipticCurve/Affine/Point.lean#L805) for the abelian group of nonsingular affine Weierstrass points.

At `e891f301`, [CurveProof.P384.laws](../proofs/p384/CurveProof.lean) establishes the obligations of [Suite.Laws](../SafeVote/Profile/Suite.lean) for the executable suite.

1. The kernel checks the two prime certificates, discriminant, generator and its inverse. Scalar inversion uses the proved prime order.
2. A bijection maps canonical points, including infinity, to nonsingular affine points. The runtime branch proofs cover opposite points, equal points, a vertical tangent, distinct affine x coordinates and projective conversion. The scalar proof follows the exact loop the suite calls.
3. Closure and the additive laws transfer through that map. Each finite member passes order multiplication. This argument uses no point-count assumption. Compressed encodings distinguish members by x and y parity.
4. The [replay and isolation check](../proofs/p384/README.md#build-measurement) covers the pinned proof dependencies, transitive axioms, kernel replay and application build. Use `make curve-proof` after the one-time cache download.

## Signature checks

The original Ed25519 change added a verifier and interoperability tests. At `787cc8ca`, the Lean proofs relate both possible answers to the affine Ed25519 equation for every key, message, signature and context. They cover canonical point encodings, rejection of small-order keys and commitments, and the SHA-512 challenge. The named ECDSA proofs use Mathlib’s curve group for P-256, P-384 and P-521 with both fixed-width and DER signatures. [Original Ed25519 change](https://github.com/SafeVote/safevote/commit/49a24a430b7e70f109295a64994461e70f2aadde22b748b3d07bfb2aebed08f3) · [Ed25519 verdict](../proofs/p384/CurveProof/EdVerdict.lean) · [ECDSA verdicts](../proofs/p384/CurveProof/Named.lean)

For ML-DSA-44, -65 and -87, the reference checks the encoded key and signature, the bounded samplers, polynomial arithmetic and the reconstructed challenge. For SLH-DSA-SHA2-128s, -192s and -256s, it recovers the FORS public key and checks the final hypertree root. The composite proofs connect these reference decisions to SafeVote’s actual signatures, including the three-part election lock. Use these statements to evaluate a proposed replacement backend. Cryptographic security assumptions, private-key operations and timing behavior require separate evidence. [ML-DSA verdicts](../SafeVote/Sig/MlVerdict.lean) · [SLH-DSA verdicts](../SafeVote/Sig/SlhVerdict.lean) · [Composite and lock verdicts](../proofs/p384/CurveProof/Composite.lean)

| Candidate | Reusable work | What still needs checking |
| --- | --- | --- |
| [HACL* Ed25519](https://hacl-star.github.io/HaclSig.html) and [libcrux Ed25519](https://github.com/cryspen/libcrux-proofs/blob/abf60f5c7774a2f8d1738be333c57e9bb0a00f35/crates/algorithms/ed25519/Readme.md) | F* verification and extracted implementations. The libcrux variant derives from HACL*. | Test the exact verification equation, canonical encodings, scalar bound and rejection of small-order A and R. The two share ancestry and cannot count as independent proofs. |
| [libcrux ML-DSA](https://github.com/cryspen/libcrux-proofs/blob/abf60f5c7774a2f8d1738be333c57e9bb0a00f35/libcrux-ml-dsa/README.md) | The cited revision reports proofs for field arithmetic, NTT polynomial arithmetic and serialization. | Identify what covers the full verification call, context handling and rejection cases for the exact parameter set and backend. Check security fixes on each target, including [the AVX2 verification advisory](https://github.com/advisories/GHSA-fhvh-vw7h-9xf3). |
| [Lean verification of curve25519-dalek](https://github.com/Beneficial-AI-Foundation/curve25519-dalek-lean-verify) | A possible source of curve arithmetic lemmas and Rust-to-Lean correspondence work. | Check proof completeness and pinned toolchain compatibility before reuse. Curve arithmetic alone cannot settle the Ed25519 byte-level acceptance rule. |

The external-backend survey has yet to establish a drop-in replacement for ECDSA, SHA-3 or SLH-DSA. An ML-KEM proof would address key encapsulation. The [signature checklist](spec/signature-proof-coverage.md) records the procedures and evidence for verification.

**Decision.** Keep protocol policy in Lean. Prefer a narrow primitive backend with a reviewed specification and a proved correspondence to the Lean operation when available. Record the version, proof coverage, assumptions, license, constant-time scope, code size and target support. Compare all published and adversarial vectors on native and Wasm, including invalid encodings. If a foreign implementation is used without a Lean correspondence theorem, explicitly list it as trusted in [assurance](assurance.md). A benchmark or agreement on test cases cannot replace this theorem.
