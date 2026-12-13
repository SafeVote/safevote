# A two-ballot P-384 shuffle

This is the curve case of [SHUFFLE-04](../../open-work.md#shuffle-04).
The [trial plan](../integer-shuffle-c3205e28/README.md#p-384-correctness-case)
sets the limits and required outcomes. The separate 50,000-row integer
trial measures the cost of changing the integer subgroup check.

## Fixed inputs

The [test prover](../../../tests/curve-shuffle-vector.ts) encrypts marks 0
and 1 using nonces 5 and 7 under the test key 19G. It swaps the rows,
rerandomizes them with 13 and 17 and checks that opening the resulting
ciphertexts yields 1 and 0. The code, canvass root, unit and prior input
are 32 copies of bytes 01, 02, 03 and 04 respectively. The stage is 0
and the mixer is 1. The [manifest](manifest.json) pins all twelve files
from two identical untimed runs, including both matrices, the three bases,
both proofs and their one-chunk commitments.

| Proof | SHA-256 leaf commitment |
| --- | --- |
| Original | `858f422fe79d813d06beca25a2d3188e97ac91399db84f202f40fe0e4ba96b45` |
| Last response incremented modulo the order | `7471d5477fed7c119050b756e64e2f538e1b4690a2f41ca540d2cbdb919f539c` |

Both canonical proofs have 660 bytes. For the diagnostic, the 32-byte
message to [RFC 9380 §8.3](https://www.rfc-editor.org/rfc/rfc9380.html#section-8.3)
is the first 32 bytes of SHA-512 on the domain-separated `mix-generator`
input. This is a proposed interpretation of [§1.5 and §1.6](../../spec/01-notation-suites.md#15-the-suite-hash-and-hash-to-scalar).
The provisional tag is `SV2-V01-with-P384_XMD:SHA-384_SSWU_RO_`.
[CURVE-05](../../open-work.md#curve-05) still requires a registration decision.
The two scalar challenges use all 64 bytes of SHA-512 reduced modulo
the order. The inner hash-to-curve expansion uses SHA-384.

## Replay

Run `make curve-shuffle-test` to regenerate the files, compare the manifest
and run the [native driver](../../../tests/CurveShuffle.lean).
The [Lean verifier](../../../SafeVote/Format2/CurveShuffle.lean) checks
the supplied stage context, matrices, proof root and generator list. The
[acceptance theorem](../../../SafeVote/Format2/CurveShuffleExact.lean)
binds a successful run to the canonical bytes and the recomputed equation.
The [size proof](../../../SafeVote/Format2/CurveShuffleCapacity.lean)
bounds the encoding by 13,338 bytes for at most 64 rows and 256 cells.
Authenticating the stage and deriving its inputs from a signed election
remain outside this diagnostic.

For measurement, use the same Apple M5 Max as the integer trial. Run the
generator and verifier once each with a 4,500-second elapsed limit and
3 GiB peak RSS per process. Record peak memory from the operating system.
Use `--measure` on both commands only for the recorded trial.

```sh
dir=$(mktemp -d)
node tests/curve-shuffle-vector.ts --measure "$dir"
cmp docs/measurements/curve-shuffle/manifest.json "$dir/manifest.json"
build/shuffle/CurveShuffle "$dir" 858f422fe79d813d06beca25a2d3188e97ac91399db84f202f40fe0e4ba96b45 --measure
```
