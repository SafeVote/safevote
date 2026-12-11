# Check SafeVote proofs with a second kernel

The [pinned Lean toolchain](../lean-toolchain) includes nanoda, an independent type checker written in Rust. Run these commands from the repository root with Lake and Python 3 on your path.

```sh
make independent-kernel
```

The [exporter](../scripts/export-proofs.lean) discovers public theorems in the `SafeVote` namespace of the built library. It includes compiler-generated public equations. Private and internal names enter the export when another theorem depends on them. A Lean 4.36.0 run on Apple silicon checked all 3,151 public roots and 23,976 declarations including dependencies.

The gate also requires 118 named results to remain in the export. These include [nonce labels and proof responses](../SafeVote/Format2/ResponseBinding.lean), [token validation](../SafeVote/Cbor/Codec.lean), [private memory ranges, review slices and completion replies](../SafeVote/Format2/DraftMemory.lean), the [assembled ballot size, review binding and exact worker result](../SafeVote/Format2/DraftFits.lean), [review consumption](../SafeVote/Format2/DraftConsumption.lean), [raw selection through signed completion](../SafeVote/Format2/DraftSelectionBinding.lean), the integer nonce reduction and zero policy, [scalar multiplication order and intermediate values](../SafeVote/Profile/ScalarSchedule.lean), [native 64-bit scalar loading and conditional power and product reconstruction](../SafeVote/Profile/NativeScalarWords.lean), [masked branch selection](../SafeVote/Format2/SimulationScan.lean), [ordered proof responses](../SafeVote/Format2/ProofAssembly.lean), [fixed-width name equality](../SafeVote/Format2/ChoiceName.lean), [one-pass selection validation](../SafeVote/Format2/DraftChoices.lean), [comparison bounds](../SafeVote/Format2/ChoiceWork.lean), the binary ballot work bound, the public cofactor conversion, ElectionGuard’s HMAC refinement, admission cutoffs, pending ballot recovery, [observer signatures and history](spec/observer-history.md), checkpoint signing, key enrollment, [registrar approval](../SafeVote/Format2/RosterApproval.lean), [device assignment](../SafeVote/Format2/DeviceAssignment.lean), disputes, agreement, last-ballot selection, tally coverage, guardian evidence and the private inventory experiment. The exporter sorts the roots, checks a minimum of 3,151 and confirms that it visited every selected name. It discards the export after the run.

The [driver](../scripts/check-independent-kernel.py) enables natural number and string literals and allows only `propext`, `Classical.choice` and `Quot.sound`. It requires nanoda’s checked count to equal the exporter's declaration count. A complete prefix can pass type checking even when the last theorem is missing. The controls exercise that case, replace a proof with its own proposition and try to admit the theorem as an extra axiom.

When the [name comparison](../SafeVote/Format2/ChoiceName.lean) was unrolled, Lean stopped generating `ChoiceName.equal.eq_1`. Comparing both exports found that single difference among public roots. The required `equal_prepare` theorem still depends on the proof that all 65 unrolled steps agree with the reference scan.

## What the second check covers

- [`electionHash_spec`](../SafeVote/ElectionGuard/Context.lean#L25) connects ElectionGuard’s HMAC to the bit-level SHA-256 specification. The upstream [SHA-256 round proof](../third_party/lean4-hash/Hash/Sha256/Fast.lean#L248) exceeded nanoda’s stack. A [private lemma](../third_party/lean4-hash/Hash/Sha256/Fast.lean#L230) now establishes the word equations before substituting vector elements. The statement is unchanged. With the pinned Lean toolchain the original and revised module produced identical C. The [vendor notes](../third_party/README.md) identify the exact source change.
- The [group parameters](../SafeVote/Profile/Parameters.lean) include `g_order`, the equation used when reducing exponents. The [four-byte conversion lemma](../SafeVote/Profile/Parameters.lean#L163) separates folding bytes from the shift arithmetic. This kept the proof within the bundled checker’s default stack on Apple silicon without changing the theorem or checker settings.
- The [choice mapping](../SafeVote/Format2/PresentedMarks.lean) connects selected option identifiers with the marks used for sealing. [Seal acceptance](../SafeVote/Format2/SealComplete.lean) covers a successfully sealed part at its proper digest. Signed-ballot roots connect the checked signatures to the enrolled credential.
- [Ordinary](../SafeVote/Format2/TallySound.lean) and [amended](../SafeVote/Format2/AmendedTallySound.lean) tally roots cover participation, group membership and conditional totals. The amended evidence also traces ciphertexts to signed inputs at the applicable definition. Each `honest_total` result requires the stated openings, sum bound and honest guardian factors.
- The [guardian proof](../SafeVote/Format2/GuardianProof.lean) and readiness extraction results require two responses to different challenges with the same commitments. A forced hash challenge is an algebraic constraint. Its probability remains an assumption about hashing.

## Limits

Run `make proofs` for Lean replay of the entire library and its project-wide axiom check. The independent gate discovers public theorem declarations by namespace. This count includes generated equations and will grow with the code. The exporter checks each required name individually. A count alone cannot detect one theorem replacing another.

The second check still relies on the build and exporter to supply the intended declarations, and on the distribution that supplies both checkers. It cannot establish that the theorem statements capture the election rules or that compiled programs implement them.
