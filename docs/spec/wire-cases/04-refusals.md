## Chapter 4 — Definition refusals

The cases below use the [chapter 14 inventory](../14-test-vectors.md#conformance-plan) at `fa152dc0`, the shuffle registry correction at `db903af8`, and the accompanying [Lean regression cases](../../../tests/WireVectors/Definition.lean). The definition cases encode complete bodies and recompute their pins after each change, so the reader reaches the named rule. The amendment cases identify which layer checked the input.

| Case | Observed result | Evidence |
| --- | --- | --- |
| Dangling option, duplicate option ID, zero votes allowed | An absent option in the style, a repeated ID in the contest, and a selection limit of zero each returned `definition.invalid`. | [Definition mutations](../../../tests/WireVectors/Definition.lean) |
| One affiliation holds the guardian threshold | Assigning both guardians to East in a two-of-two election returned `definition.invalid`. | [Guardian affiliation mutation](../../../tests/WireVectors/Definition.lean) |
| Unknown ciphertext type and reserved `commit` | Each returned `definition.registry`. | [Ciphertext registry checks](../../../tests/WireVectors/Definition.lean) |
| Reserved shuffle `hash-only` | Replacing `tw-rows` in an open contest returned `definition.registry` under both the ordinary and open-preview readers. | [Shuffle registry checks](../../../tests/Authorities.lean) |
| Different shuffle types in one group | **Pending as a single-fault case.** Two contests in one group can both use `tw-rows`. Changing the second to `hash-only` also introduces a reserved type and returns `definition.registry`. The inventory asks for `definition.invalid` from the group mismatch alone. [`contest_open_fields`](../../../SafeVote/Format2/DefinitionRules.lean) proves that every accepted open contest has `tw-rows` at field 14. Applying the theorem to both contests rules out two distinct registered algorithms in the current profile. The [registry decision](../../open-work.md#spec-02) must resolve the frozen case before closure. | [Two-contest case](../../../tests/WireVectors/Definition.lean) · [Shuffle registry](../10-tally.md#102-the-open-path) |
| Limit over the local bound and ranked contest at the core verifier | One extra declared contest returned `limits.exceeded`. A Borda contest with two ranks returned `class.unsupported`. | [Limit and class checks](../../../tests/WireVectors/Definition.lean) |
| Predecessor two version numbers below its successor | Version 2 accepted its version 1 predecessor. Version 3 naming the same version 1 body returned `definition.history`. | [History check](../../../tests/WireVectors/Definition.lean) |
| Change to a fixed preset field | A witnessed election that changed the fixed ballot-replacement rule returned `definition.preset`; extending the open retention dates passed. | [Signed preset replay](../../../tests/test_preset_definition.ts) |
| Amendment names the wrong previous version | The witnessed SVD1 with a validly signed first amendment naming the version 2 digest as its predecessor returned `amend.chain`. | [Signed definition replay](../../../tests/test_definition.ts) · [Retained inputs](../../../tests/fixtures/definition-amend.txt) |
| Amendment replaces a witness key | The title correction passed. The issuer and reviewer signed the same correction with a different witness public key in the successor. The witnessed definition replay returned `amend.field`. | [Signed definition checks](../../../tests/test_chapter_four_amendments.ts) |
| Amendment keeps old votes after adding an option | The new contest kept Yes and No and added Undecided. The witnessed definition replay accepted `void` and reported the added option. Signing `count` for the same successor returned `amend.contests`. | [Signed option checks](../../../tests/test_chapter_four_amendments.ts) |
| State-zero ballot after the first amendment | Admission replay verified the state-zero ballot cast before the title correction and kept its city selection. Putting the same signed ballot immediately after the correction returned `ballot.state`. Both branches supplied the original roll, credential, encrypted part and signed header. | [Signed admission checks](../../../tests/test_chapter_four_amendments.ts) |

The [public fixture](../../../tests/fixtures/chapter-four-amendments.txt.gz) retains one ceremony and six independently cosigned checkpoints. The tests reconstruct four complete SVD1 definition records and two SVA1 admission records. Using an accepted branch’s checkpoint on its refused partner returns `log.root` in all three pairs. The [witnessed amendment suite](../../../tests/test_definition.ts) also exercises a swapped authority, reordered options and a stale ballot after two amendments.

Run from the repository root with the pinned toolchain and built verifier.

```sh
make wire-vectors
lake env lean --run tests/Authorities.lean
node tests/test_definition.ts
node tests/test_chapter_four_amendments.ts
node tests/test_preset_definition.ts
```

Reproduce the six amendment branches with the public test seed. Two independent runs produced 577,456 bytes before compression, with SHA-256 `a38bc9052ea1c89d6926e443faff7df2e1aafcb48517fb4ad79e43b5acfd5cd2`.

```sh
make build/fixture-openssl
node tests/generate-views.ts --fixed-vectors --definition-amend --chapter-four-refusals > build/chapter-four-amendments.txt
gzip -dc tests/fixtures/chapter-four-amendments.txt.gz | cmp - build/chapter-four-amendments.txt
```
