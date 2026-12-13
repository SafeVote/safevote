# P-384 group laws for SafeVote

[CurveProof.P384.laws](CurveProof.lean) proves
`SafeVote.Profile.P384.suite.Laws` with no parameters. The theorem refers to
the [runtime suite](../../SafeVote/Profile/P384.lean) used by the ballot
and count verifiers. It lets a proof that takes `Suite.Laws` use the
concrete P-384 operations.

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

[Check.lean](Check.lean) requires the exact statement above. It rejects
axioms beyond `propext`, `Classical.choice` and `Quot.sound` for both the
group laws and the equivalence of point representations. Cached dependency
artifacts speed up elaboration. The fresh replay also checks the declarations
imported from those artifacts.

## How the proof reaches the verifier

1. The kernel checks Pratt certificates for the [field modulus](CurveProof/FieldPrime.lean)
   and [subgroup order](CurveProof/Primes.lean). Both use the constants from
   [Ecdsa.lean](../../SafeVote/Sig/Ecdsa.lean). Run `python3 proofs/p384/primes.py field`
   and `python3 proofs/p384/primes.py order` to regenerate the certificate
   lists offline. The generator supplies data to the checker.
2. [Affine.lean](CurveProof/Affine.lean) checks the discriminant and identifies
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
   addition loop for every natural scalar with the first scalar set to
   zero. This is how the suite implements a single scalar multiplication.
   [Generator.lean](CurveProof/Generator.lean) checks the base point, its
   inverse and their product. [Scalars.lean](CurveProof/Scalars.lean)
   discharges the scalar bounds and modular inverse law.
5. [member_from](CurveProof.lean) characterizes membership as `n • P = 0` on
   canonical points. The verifier checks this condition for each finite
   point. The proof transfers closure, associativity, commutativity and
   the scalar laws from Mathlib without using the size of the entire curve.

## Scope

The result proves the group interface. The discrete logarithm assumption,
timing behavior, ECDSA signature procedure, hash-to-group domain choice and
a general election admission policy have separate evidence requirements.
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
