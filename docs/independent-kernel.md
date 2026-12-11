# Check selected proofs with a second kernel

The [pinned Lean toolchain](../lean-toolchain) includes nanoda, an independent type checker written in Rust. Run these commands from the repository root with Lake and Python 3 on your path.

```sh
make independent-kernel
```

The [exporter](../scripts/export-proofs.lean) names the theorem roots. They cover the prime subgroup order, admission cutoffs, pending ballot recovery, [observer signatures and history](spec/observer-history.md), checkpoint signing, key enrollment, [device assignment](../SafeVote/Format2/DeviceAssignment.lean), disputes, agreement, last-ballot selection, tally coverage, guardian and encrypted column evidence, and the private inventory experiment. It reads the built library and exports the full dependencies of each named theorem. The export is temporary. A Lean 4.36.0 run on Apple silicon checked 50 roots and 14,482 declarations including dependencies.

The [driver](../scripts/check-independent-kernel.py) enables natural number and string literals and allows only `propext`, `Classical.choice` and `Quot.sound`. It requires nanoda’s checked count to equal the exporter's declaration count. A complete prefix can pass type checking even when the last theorem is missing. The controls exercise that case, replace a proof with its own proposition and try to admit the theorem as an extra axiom.

## What the second check covers

- The [group parameters](../SafeVote/Profile/Parameters.lean) include `g_order`, the equation used when reducing exponents. The [four-byte conversion lemma](../SafeVote/Profile/Parameters.lean#L163) separates folding bytes from the shift arithmetic. This kept the proof within the bundled checker’s default stack on Apple silicon without changing the theorem or checker settings.
- The [choice mapping](../SafeVote/Format2/PresentedMarks.lean) connects selected option identifiers with the marks used for sealing. [Seal acceptance](../SafeVote/Format2/SealComplete.lean) covers a successfully sealed part at its proper digest. Signed-ballot roots connect the checked signatures to the enrolled credential.
- [Ordinary](../SafeVote/Format2/TallySound.lean) and [amended](../SafeVote/Format2/AmendedTallySound.lean) tally roots cover participation, group membership and conditional totals. The amended evidence also traces ciphertexts to signed inputs at the applicable definition. Each `honest_total` result requires the stated openings, sum bound and honest guardian factors.
- The [guardian proof](../SafeVote/Format2/GuardianProof.lean) and readiness extraction results require two responses to different challenges with the same commitments. A forced hash challenge is an algebraic constraint. Its probability remains an assumption about hashing.

## Limits

Run `make proofs` for full library replay and the project-wide axiom check. The independent gate checks only the named roots and their dependencies.

The second check still relies on the build and exporter to supply the intended declarations, and on the distribution that supplies both checkers. It cannot establish that the theorem statements capture the election rules or that compiled programs implement them.
