# Check selected proofs with a second kernel

The [pinned Lean toolchain](../lean-toolchain) includes nanoda, an independent type checker written in Rust. Run these commands from the repository root with Lake and Python 3 on your path.

```sh
make independent-kernel
```

The [exporter](../scripts/export-proofs.lean) names the theorem roots. They cover the prime subgroup order, admission cutoffs, pending ballot recovery, [observer signatures and history](spec/observer-history.md), checkpoint signing, key enrollment, [device assignment](../SafeVote/Format2/DeviceAssignment.lean), disputes, agreement, last-ballot selection, tally coverage, guardian and encrypted column evidence, and the private inventory experiment. It reads the built library and exports the full dependencies of each named theorem. The export is temporary. A Lean 4.36.0 run on Apple silicon checked 29 roots and 12,376 declarations including dependencies.

The [driver](../scripts/check-independent-kernel.py) enables natural number and string literals and allows only `propext`, `Classical.choice` and `Quot.sound`. It requires nanoda’s checked count to equal the exporter's declaration count. A complete prefix can pass type checking even when the last theorem is missing. The controls exercise that case, replace a proof with its own proposition and try to admit the theorem as an extra axiom.

## Limits

Keep running `make proofs` for the full Lean replay and axiom check. With the bundled nanoda 0.4.17 on macOS, checking [`g_order`](../SafeVote/Profile/Parameters.lean) alone overflowed the checker’s stack. The second check therefore leaves out that theorem and dependent results such as [`GroupEvidence.honest_total`](../SafeVote/Format2/TallySound.lean). None is supplied as an axiom.

This checks proof terms as exported. It still relies on the build and exporter to supply the intended declarations, and on the distribution that supplies both checkers. It cannot establish that the theorem statements capture the election rules or that compiled programs implement them.
