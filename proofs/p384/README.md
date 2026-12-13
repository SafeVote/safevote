# P-384 group laws, ECDSA and Ed25519 verification

[CurveProof.P384.laws](CurveProof.lean) proves
`SafeVote.Profile.P384.suite.Laws` with no parameters. The theorem refers to
the [runtime suite](../../SafeVote/Profile/P384.lean) used by the ballot
and count verifiers. It lets a proof that takes `Suite.Laws` use the
concrete P-384 operations.

The [ECDSA proofs](#ecdsa-verdicts) share coordinate proofs across
P-256, P-384 and P-521. The [Ed25519 proofs](#ed25519-verdict) use
the twisted Edwards curve. They relate the signature verifier's decisions to
the mathematical group equation for any key, signature, message and context.

## Replay from the repository root

Use the Lean version in [lean-toolchain](lean-toolchain). The first command
downloads the pinned proof dependencies and Mathlib's prebuilt modules.
The second builds the proof, audits the axioms and replays the entire
import graph into a fresh kernel environment.

```sh
make curve-proof-cache
make curve-proof
```

[Full CI](../../.github/workflows/full.yml) runs the [same check](../../.github/workflows/curve.yml)
on its own runner. The application has no Mathlib dependency. This
[package](lakefile.toml) imports SafeVote by relative path and pins Mathlib
to `fc4f59e577feb1a4956671bc04ac18aaaf8cd842`. The [manifest](lake-manifest.json)
pins its transitive dependencies. The files combining Mathlib with the
older SafeVote import style can produce Lake module migration warnings.

[Check.lean](Check.lean) pins the suite, Ed25519 base order and six signature statements. It rejects
axioms beyond `propext`, `Classical.choice` and `Quot.sound` for the group
laws, point equivalence and each signature theorem. Cached dependency
artifacts speed up elaboration. The fresh replay also checks the declarations
imported from those artifacts.

## How the proof reaches the verifier

1. The kernel checks Pratt certificates for the [field modulus](CurveProof/FieldPrime.lean)
   and [subgroup order](CurveProof/Primes.lean). Both use the constants from
   [Ecdsa.lean](../../SafeVote/Sig/Ecdsa.lean). Run `python3 proofs/p384/primes.py field`
   and `python3 proofs/p384/primes.py order` to regenerate the certificate
   lists offline. The generator supplies data to the checker.
2. [Domains.lean](CurveProof/Domains.lean) checks each discriminant.
   [Affine.lean](CurveProof/Affine.lean) identifies
   canonical runtime points with Mathlib’s nonsingular affine points,
   including infinity. [Encoding.lean](CurveProof/Encoding.lean) proves the
   fixed width and injectivity on members. For equal x, the two possible
   square roots are negatives of each other. The parity bit distinguishes
   them whenever they differ.
3. [Representation.lean](CurveProof/Representation.lean) relates integer
   projective coordinates to field points and keeps the runtime denominator
   bounds. [Inverse.lean](CurveProof/Inverse.lean) uses the verified Euclidean
   loop to recover affine coordinates. [Double.lean](CurveProof/Double.lean)
   and [Add.lean](CurveProof/Add.lean) prove that the actual integer branches
   produce the mathematical sum, including the identity, inverse points
   and a vertical tangent.
4. [Combination.lean](CurveProof/Combination.lean) proves the doubling and
   addition loop for every pair of natural scalars. The suite sets the
   first scalar to zero for a single scalar multiplication.
   [Generator.lean](CurveProof/Generator.lean) checks the base point, its
   inverse and their product. [Scalars.lean](CurveProof/Scalars.lean)
   discharges the scalar bounds and modular inverse law.
5. [member_from](CurveProof.lean) characterizes membership as `n • P = 0` on
   canonical points. The verifier checks this condition for each finite
   point. The proof transfers closure, associativity, commutativity and
   the scalar laws from Mathlib without using the size of the entire curve.

## ECDSA verdicts

[Domains.lean](CurveProof/Domains.lean) takes the coefficients, moduli and
base points directly from the verifier. Each curve has a nonzero discriminant
and its base point passes the finite point check. The kernel checks that both
moduli are prime. The additional Pratt certificates cover
[P-256](CurveProof/P256Primes.lean) and the [P-521 order](CurveProof/P521Order.lean).
Run `python3 proofs/p384/primes.py` with `p256-field`, `p256-order` or
`p521-order` to reproduce those lists. For the [P-521 field](CurveProof/P521Field.lean)
the proof applies Mathlib’s Lucas–Lehmer theorem.

[GroupEquation](CurveProof/Equation.lean) specifies the decision using
the inverse of the signature scalar in the prime field and the sum of
two scalar multiples in Mathlib. The input key must have canonical
coordinates on the curve. Infinity fails. At a finite sum, its x coordinate
reduced modulo the order must equal the first signature scalar.
`combination_eq` proves the two-scalar loop computes that sum and
`equation_iff` connects the decoded checks to this specification.

| Verdict for arbitrary input bytes | Kernel-checked result |
| --- | --- |
| P-256, P-384 and P-521, fixed width and DER | [`p256_sha256`, `p384_sha384`, `p521_sha512`](CurveProof/Named.lean) |
| All five two-part combinations, both encodings | [`Composite.verdict`](CurveProof/Composite.lean) |
| Three-part election lock | [`Composite.lock_verdict`](CurveProof/Composite.lean) |

Each result covers acceptance and refusal. For the composite schemes, the
representative includes the algorithm label, the length and bytes of the
application context, and the prescribed prehash of the message. ECDSA
then hashes that representative using its own named digest. [Representative bytes](../../SafeVote/Sig/Representative.lean) · [SHA-2 specifications](../../docs/spec/signature-proof-coverage.md#sha-2)

At `787cc8ca`, the two-part verdict uses the ML-DSA reference procedure
and the ECDSA group equation. The election-lock verdict requires the
ML-DSA-65, fixed-width P-384 and SLH-DSA-SHA2-192s conditions on the
same representative, with the prescribed context for each component.
The ML-DSA proof covers the sparse hint, polynomial transforms and
challenge reconstruction. The SLH-DSA proof derives its decision from
the FORS public key and the final XMSS root. [ML-DSA verdicts](../../SafeVote/Sig/MlVerdict.lean) · [SLH-DSA verdicts](../../SafeVote/Sig/SlhVerdict.lean) · [Composite and lock theorems](CurveProof/Composite.lean)

## Ed25519 verdict

1. [EdPrimes](CurveProof/EdPrimes.lean) checks primality of the field modulus
   and base-point order from the verifier. Regenerate the two certificate
   lists with `python3 proofs/p384/primes.py ed25519-field` and
   `python3 proofs/p384/primes.py ed25519-order`.
2. [EdDecode](CurveProof/EdDecode.lean) proves that the decoder accepts
   exactly the canonical encodings. [EdRoot](CurveProof/EdRoot.lean)
   proves that recovery reaches a square-root branch. The sign bit
   [selects a unique x](CurveProof/EdUnique.lean).
3. [EdGroup](CurveProof/EdGroup.lean) builds an affine commutative group
   using [nonzero denominators](CurveProof/EdComplete.lean),
   [closure](CurveProof/EdClosure.lean) and [associativity](CurveProof/EdAssoc.lean).
   [Addition](CurveProof/EdExtended.lean), [equality](CurveProof/EdEquality.lean)
   and [scalar multiplication](CurveProof/EdScalar.lean) relate the executable
   extended coordinates to this group.
4. [EdVerdict](CurveProof/EdVerdict.lean) proves the exact order of the base
   point and both directions of the [SafeVote verdict](../../docs/spec/signature-proof-coverage.md#ed25519-group-calculation).
   It uses the [SHA-512 specification](../../SafeVote/Sig/Sha512Spec.lean) and applies the two small-order checks
   to arbitrary curve points.

## Scope

The discrete logarithm assumption, timing behavior, hash-to-group domain
choice and election admission policy have separate evidence requirements.
The [paired count](../../docs/spec/draft-choice-evidence.md#paired-sum-counts)
exercises a signed binary sum election using these operations.

## Build measurement

On 12 December 2026, the isolated check of `e891f301` used an Apple M5 Max,
macOS 27.2.1 and Lean 4.36.0 (`611c117`). These are single observations
with other jobs running. Time and peak resident memory come from
`/usr/bin/time -l`.

| Step | Wall seconds | Peak resident bytes |
| --- | ---: | ---: |
| Build the proof package from clean local sources | 20.03 | 2,387,410,944 |
| Replay the package and imported declarations with `leanchecker --fresh CurveProof` | 258.66 | 2,784,034,816 |

The initial build had the application’s compiled modules and the pinned
third-party dependencies cached. There were no compiled `CurveProof`
modules. The time excludes fetching dependencies. The separate axiom audit
reported the three standard axioms for both roots. A control substituting
a new axiom of the same type failed the audit.

To check isolation, build `lake build safevote` in a clean source tree
before adding `proofs/p384`. Save the binary digest and the output of
`python3 -IB scripts/kit_verifier.py .`. Restore the proof package, run
the two commands above and repeat the application build in the same
directory. Both inventories matched the [278 reviewed modules](../../scripts/kit_verifier_modules.txt).
The executable was 110,497,136 bytes both times with SHA-256
`8943504af82b560ef487cb4f474022ab5b947f3d99108bbdfe5814d92d7ccd76`.

This comparison holds the application source fixed. At this revision
`doubledCoordinates` and `Curve.combinationWith` are visible to the proof
package so its theorems can unfold the runtime definitions directly.
