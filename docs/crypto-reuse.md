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

Use [Mathlib v4.36.0 at fc4f59e](https://github.com/leanprover-community/mathlib4/blob/fc4f59e577feb1a4956671bc04ac18aaaf8cd842/Mathlib/AlgebraicGeometry/EllipticCurve/Affine/Point.lean#L805) for the abelian group of nonsingular affine Weierstrass points. It matches our Lean version. Put the dependency in a separate proof package importing SafeVote. Keep the application, native library and Wasm build independent of Mathlib.

1. Instantiate the curve over the P-384 prime field. Discharge primality and nonsingularity and check the actual base point and order.
2. Map accepted runtime points to mathematical points including infinity. Show the map is injective on the representation used for equality, or normalize first. Prove that addition, negation and scalar multiplication agree with the mathematical operations, including exceptional inputs.
3. Transfer associativity, commutativity and identity along this map into [Suite.Laws](../SafeVote/Profile/Suite.lean). Prove the membership, subgroup, scalar and encoding obligations separately. An abstract group theorem alone says nothing about the executable formulas.
4. Pin the proof dependencies, replay the kernel and audit axioms for the complete bridge in its own gate. Measure cold build and replay cost. Check that the application dependency graph and binary size are unchanged.

## Signature checks

[The Ed25519 change](https://github.com/SafeVote/safevote/commit/49a24a430b7e70f109295a64994461e70f2aadde22b748b3d07bfb2aebed08f3) implemented signature verification. Its tests establish interoperability on the inputs tried. Keep the current Lean checks as the format reference while evaluating stronger implementations.

| Candidate | Reusable work | What still needs checking |
| --- | --- | --- |
| [HACL* Ed25519](https://hacl-star.github.io/HaclSig.html) and [libcrux Ed25519](https://github.com/cryspen/libcrux-proofs/blob/abf60f5c7774a2f8d1738be333c57e9bb0a00f35/crates/algorithms/ed25519/Readme.md) | F* verification and extracted implementations. The libcrux variant derives from HACL*. | Test the exact verification equation, canonical encodings, scalar bound and rejection of small-order A and R. The two share ancestry and cannot count as independent proofs. |
| [libcrux ML-DSA](https://github.com/cryspen/libcrux-proofs/blob/abf60f5c7774a2f8d1738be333c57e9bb0a00f35/libcrux-ml-dsa/README.md) | The cited revision reports proofs for field arithmetic, NTT polynomial arithmetic and serialization. | Identify what covers the full verification call, context handling and rejection cases for the exact parameter set and backend. Check security fixes on each target, including [the AVX2 verification advisory](https://github.com/advisories/GHSA-fhvh-vw7h-9xf3). |
| [Lean verification of curve25519-dalek](https://github.com/Beneficial-AI-Foundation/curve25519-dalek-lean-verify) | A possible source of curve arithmetic lemmas and Rust-to-Lean correspondence work. | Check proof completeness and pinned toolchain compatibility before reuse. Curve arithmetic alone cannot settle the Ed25519 byte-level acceptance rule. |

For ECDSA, SHA-3 and SLH-DSA the survey has yet to establish a drop-in proven replacement. An ML-KEM proof would address key encapsulation, a different operation from ML-DSA signature verification. No absence claim about the wider literature follows from this shortlist.

**Decision.** Keep protocol policy in Lean. Prefer a narrow primitive backend with a reviewed specification and a proved correspondence to the Lean operation when available. Record the version, proof coverage, assumptions, license, constant-time scope, code size and target support. Compare all published and adversarial vectors on native and Wasm, including invalid encodings. If a foreign implementation is used without a Lean correspondence theorem, explicitly list it as trusted in [assurance](assurance.md). A benchmark or agreement on test cases cannot replace this theorem.
