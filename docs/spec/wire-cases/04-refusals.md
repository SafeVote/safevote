## Chapter 4 — Definition refusals

The cases below use the [chapter 14 inventory](../14-test-vectors.md#conformance-plan) at `fa152dc0`, the shuffle registry correction at `db903af8`, and the accompanying [Lean regression cases](../../../tests/WireVectors/Definition.lean). The definition cases encode complete bodies and recompute their pins after each change, so the reader reaches the named rule. The amendment cases identify which layer checked the input.

| Case | Observed result | Evidence |
| --- | --- | --- |
| Dangling option, duplicate option ID, zero votes allowed | An absent option in the style, a repeated ID in the contest, and a selection limit of zero each returned `definition.invalid`. | [Definition mutations](../../../tests/WireVectors/Definition.lean) |
| One affiliation holds the guardian threshold | Assigning both guardians to East in a two-of-two election returned `definition.invalid`. | [Guardian affiliation mutation](../../../tests/WireVectors/Definition.lean) |
| Unknown ciphertext type and reserved `commit` | Each returned `definition.registry`. | [Ciphertext registry checks](../../../tests/WireVectors/Definition.lean) |
| Reserved shuffle `hash-only` | Replacing `tw-rows` in an open contest returned `definition.registry` under both the ordinary and open-preview readers. | [Shuffle registry checks](../../../tests/Authorities.lean) |
| Different shuffle types in one group | **Pending as a single-fault case.** Two contests in one group can both use `tw-rows`. Changing the second to `hash-only` also introduces a reserved type and returns `definition.registry`. The inventory asks for `definition.invalid` from the group mismatch alone. The registry has one usable type. | [Two-contest case](../../../tests/WireVectors/Definition.lean) · [Shuffle registry](../10-tally.md#102-the-open-path) |
| Limit over the local bound and ranked contest at the core verifier | One extra declared contest returned `limits.exceeded`. A Borda contest with two ranks returned `class.unsupported`. | [Limit and class checks](../../../tests/WireVectors/Definition.lean) |
| Predecessor two version numbers below its successor | Version 2 accepted its version 1 predecessor. Version 3 naming the same version 1 body returned `definition.history`. | [History check](../../../tests/WireVectors/Definition.lean) |
| Change to a fixed preset field | A witnessed election that changed the fixed ballot-replacement rule returned `definition.preset`; extending the open retention dates passed. | [Signed preset replay](../../../tests/test_preset_definition.ts) |
| Amendment names the wrong previous version | The witnessed SVD1 with a validly signed first amendment naming the version 2 digest as its predecessor returned `amend.chain`. | [Signed definition replay](../../../tests/test_definition.ts) · [Retained inputs](../../../tests/fixtures/definition-amend.txt) |
| Amendment replaces a witness key | The original title amendment passed. Changing one witness public key in the successor body returned `amend.field` in the amendment effect checker. | [Witness-key check](../../../tests/WireVectors/Definition.lean) |
| Amendment keeps old votes after adding an option | Both definition bodies passed parsing. Adding No to the existing Yes column with effect `void` passed. Changing that instruction to `count` returned `amend.contests`. | [Option effect check](../../../tests/WireVectors/Definition.lean) |
| State-zero ballot after the first amendment | The timeline accepted the original signed state-zero header before the first signed amendment. Reversing their order returned `ballot.state`. | [Ordered scan](../../../tests/WireVectors/Definition.lean) · [Retained entries](../../../tests/fixtures/definition-amend.txt) |

The witness-key, new-option and first-amendment ordering cases above exercise the production effect checker and timeline. Their inputs do not include separate witnessed checkpoints for those exact failures. The [witnessed amendment suite](../../../tests/test_definition.ts) also exercises a swapped authority, reordered options and a stale ballot after two amendments.

Run from the repository root with the pinned toolchain and built verifier.

```sh
make wire-vectors
lake env lean --run tests/Authorities.lean
node tests/test_definition.ts
node tests/test_preset_definition.ts
```
