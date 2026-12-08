# SafeVote master plan

**Current milestone:** build the first offline election-context check for the ElectionGuard 2.1.0 design. **Next deliverable:** verify the parameter and manifest hashes against independent test values. The existing Lean kernel implements a plaintext reference tally and a Helios arithmetic check. ElectionGuard verification is planned work.

## Purpose and architecture

SafeVote’s long-term goal is an independently checkable voting implementation suitable for evaluation in US and EU national, state and municipal elections. The first product is a deterministic offline verifier. An auditor should be able to take the same public evidence to a different machine and reproduce the result. Every success must say which claim the evidence supports.

| Layer | Responsibility | Entry point |
| --- | --- | --- |
| Election rules | Validate the manifest and already-adjudicated ballots. Give cryptographic tally tests a simple, independently understandable counting rule. Today this covers approval contests, a single ballot style and one bounded batch. | [Core](SafeVote/Core.lean) · [Counting proofs](SafeVote/Proofs.lean) |
| Protocol verification | Check public cryptographic evidence under an explicitly named protocol and version. Today the Helios operation checks the product of ciphertexts for one selection. The host supplies its context. | [Helios check](SafeVote/Helios.lean) · [Claim boundaries](docs/assurance.md) |
| Encoding and clients | Bound and decode input once. Keep validation and counting in Lean. Swift, Kotlin/JNI, Rust and Python call the C ABI. Node TypeScript calls the local executable. | [Wire contract](docs/wire.md) · [C header](native/safevote.h) · [Host clients](docs/clients.md) |

The kernel consumes local data. Network services, OpenAPI, publication and ledgers are outside this phase. A transport decision cannot establish who was entitled to vote, which ballots reached the record, or whether a voter’s device captured their intent.

## Design decisions

1. **Use ElectionGuard 2.1.0 as a research profile.** Its numbered checks supply a concrete verification sequence. Start with the exact election context because a mathematically correct proof or tally can refer to a different election. Keep the Helios operation under its existing name and parameters. The new profile has its own versioned decoder.
2. **Use Belenios to define trust assumptions.** Specify who issues credentials, which records attest to eligibility, and how final ballot dispositions are determined. The v1 record ID establishes uniqueness only within its input batch. The Belenios implementation is reference-only under the project’s reuse decision. [Review, license details and pinned sources](docs/protocol-review.md)
3. **Separate consistency from authenticity.** Recomputing a digest proves a relationship among supplied bytes. An auditor also needs a trusted election identifier or commitment obtained independently of the submitted record. Record the source of that trust in any claim about a particular election.

## Next agent task — bind the election context

Work from Verification 1 and §§3.1 and 5.5.1 of the [archived 2.1.0 design](references/protocols/electionguard-2.1.pdf). Implement a profile-specific Lean check with a narrow success result for election-context consistency.

1. Write down the input bytes, supported standard group, specification version, guardian count, quorum, raw manifest bytes and claimed digests. Require the fixed parameters for the profile and a valid quorum. Pick bounded input sizes and distinguish the SafeVote wire version from the ElectionGuard design and serialization versions. The v1 token limit is 617 characters. A standard ElectionGuard modulus spans 1,024 hex digits.
2. Compute `H_P` from the specified domain and parameter encodings. Compute `H_B` from `H_P` and the length-prefixed manifest file bytes. Preserve those bytes through the client boundary. Record the hash implementation and what the formal argument assumes about it.
3. Add the [independently reproduced five-guardian test value](docs/protocol-review.md#electionguard--what-the-verifier-can-establish) and a manifest fixture with an expected `H_B` produced independently of the Lean code. With claims held fixed, test a changed manifest byte, changed quorum, substituted group parameter and wrong version. Exercise the actual wire entry point as well as the typed functions.
4. **Done when** Lean proves that acceptance entails the parameter checks and equality with both recomputed digests, the public examples pass, the altered examples reject, and `make test` still passes the original v1 examples. Document the result as context consistency. Ballot or election verification needs additional evidence.

## Subsequent milestones

| Order | Deliverable | Evidence required to finish |
| --- | --- | --- |
| 2 | **Verify a ballot in context.** Check guardian public material and joint key, election binding, selection proofs and contest limits for an explicitly supported ballot profile. | An independent, version-matched valid ballot passes. Wrong-context and invalid-proof examples reject. Identify which claims are checked in Lean and which rest on cryptographic assumptions. |
| 3 | **Verify the offline record.** Account for all submitted records in the supported profile. Enforce uniqueness across cast and challenged ballots, verify challenges, aggregate cast ballots, and check decryption evidence for the declared quorum. | A complete independent public record reproduces its expected totals. A missing required artifact, repeated ballot, changed tally, invalid challenge or insufficient decryption evidence prevents a successful result. Unsupported features produce an explicit error. Describe completeness relative to the evidence available to the auditor. |
| 4 | **Prove portability with the same vectors.** Package the core for the first device target and exercise the public interface there. Add browser Wasm if a browser consumer needs it. | Host checks already cover five adapters on macOS. The Swift wrapper compiles for arm64 iOS and simulator. A device milestone requires a linked target runtime and a passing end-to-end fixture on the named target. |
| 5 | **Evaluate one jurisdiction and voting channel.** Select the applicable contest rules, evidence of voter intent, eligibility, accessibility, privacy and audit procedures. Model role compromise and trustee loss. | A jurisdiction-specific requirements map, independent protocol and implementation review, operational tests and an assessment of the applicable certification path. See the [public-election scope](docs/assurance.md#public-election-rules). |

## Working in this repository

- Run `make demo` for a worked example and `make test` for the Lean build, kernel proof replay, native integration tests and archive integrity check. For binding changes run `scripts/check-clients.sh` with the affected host names after building, or `make clients` with all toolchains installed. [Test suite](tests/test_core.py) · [Client prerequisites](docs/clients.md#host-clients)
- Keep external research in the [catalog](references/README.md) and the pinned [Helios source](third_party/README.md) intact. Write original Lean from the selected public specification. For external test material record its origin, revision, terms and expected result. Use public or synthetic evidence free of voter identities and secret keys.
- For each completed milestone, update the current milestone above and the [assurance notes](docs/assurance.md) with the implementation path, proof names, tests and remaining trust assumptions. Commit and push coherent checkpoints to the configured repository. Report the targets actually exercised.
