# Check selected proofs with a second kernel

The [pinned Lean toolchain](../lean-toolchain) includes nanoda, an independent type checker written in Rust. Run these commands from the repository root with Lake and Python 3 on your path.

```sh
make independent-kernel
```

The [exporter](../scripts/export-proofs.lean) names the theorem roots. They cover the prime subgroup order, admission cutoffs, pending ballot recovery, [observer signatures and history](spec/observer-history.md), checkpoint signing, key enrollment, [device assignment](../SafeVote/Format2/DeviceAssignment.lean), disputes, agreement, last-ballot selection, tally coverage, guardian and encrypted column evidence, and the private inventory experiment. It reads the built library and exports the full dependencies of each named theorem. The export is temporary. A Lean 4.36.0 run on Apple silicon checked 29 roots and 12,376 declarations including dependencies.

The [driver](../scripts/check-independent-kernel.py) enables natural number and string literals and allows only `propext`, `Classical.choice` and `Quot.sound`. It requires nanoda’s checked count to equal the exporter's declaration count. A complete prefix can pass type checking even when the last theorem is missing. The controls exercise that case, replace a proof with its own proposition and try to admit the theorem as an extra axiom.

## Limits

Keep running `make proofs` for the full Lean replay and axiom check. On a Mac with Apple silicon, [nanoda 0.4.17 bundled with Lean 4.36.0](https://github.com/leanprover/lean4/blob/v4.36.0/src/CMakeLists.txt#L1076) overflowed its stack on two separate exports, each with one root and all its dependencies. Both remain outside the independent gate. Neither is admitted as an axiom.

| Root | Declarations exported |
| --- | ---: |
| [`SafeVote.Profile.g_order`](../SafeVote/Profile/Parameters.lean#L221) | 2,036 |
| [`SafeVote.Format2.Tally.GroupEvidence.honest_total`](../SafeVote/Format2/TallySound.lean#L158) | 11,272 |

With `num_threads=2`, nanoda [sets each worker’s stack](https://github.com/ammkrn/nanoda_lib/blob/4c544ed4099c8227f07d5de77ad1e69fb0740a27/src/tc.rs#L156-L185) to [16 MiB](https://github.com/ammkrn/nanoda_lib/blob/4c544ed4099c8227f07d5de77ad1e69fb0740a27/src/lib.rs#L23), even with `RUST_MIN_STACK=536870912`. With `num_threads=1`, both exports still overflowed on the main thread after `ulimit -S -s 65520` raised its stack limit to this Mac’s hard limit of 65,520 KiB. The driver’s controls passed in both configurations.

Next, try the same single-root exports serially on a host with a larger stack limit. Retain the axiom policy and require the checked and exported declaration counts to agree before expanding the gate.

This checks proof terms as exported. It still relies on the build and exporter to supply the intended declarations, and on the distribution that supplies both checkers. It cannot establish that the theorem statements capture the election rules or that compiled programs implement them.
