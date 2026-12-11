# Replay an edited election record

The [Format 2 test](../fuzz_format2.ts) gives native Lean and WebAssembly the same signed tally record and election codes. A failure prints the command to replay that exact case. Run these commands from the repository root with the [development tools](../../docs/development.md) installed.

```sh
make build wasm
node tests/fuzz_format2.ts --cases 300
node tests/fuzz_format2.ts --seeds 1,2,3 --cases 300
node tests/fuzz_format2.ts --seed 3 --case 117
```

The default seed is 1. The second campaign runs 300 cases **per seed**. Case numbers start at zero. Keep the source revision, seed and case number together so another reviewer can reproduce the input.

The [corpus](../fuzz-format2/corpus.ts) starts each seed with known outcomes, including the library vote, an election with no counted ballots, district results and signed records that must fail. Later cases change pins, substitute entries, flip bits or damage the framing. The test checks the native exit status and compares the complete ballot report or refusal byte for byte after removing the CLI’s final newline. For accepted records it checks the complete report, including each ballot, expected totals for each group and both log roots. It hashes the original entries independently to obtain the expected roots.

### Which refusals have an independent answer?

Cases 45–62 remove complete attachments, damage a ballot entry inside a well-framed packet, repeat an entry or move a genuine signature to the other checkpoint. Their expected codes come from the [wire layout](../../docs/spec/tally-wire.md#byte-layout), [log rules](../../docs/spec/07-log.md) and [refusal registry](../../docs/spec/12-verification.md). The [test CBOR decoder](../reference/cbor.ts) also checks the seven malformed entries. For random edits the corpus uses the original frame boundaries to identify a changed digest-bound body. The [test log reader](../reference/log.ts) distinguishes a malformed checkpoint (`log.checkpoint`, a local reader code) from a changed signature under the same key (`log.signature`).

For a copied entry the test [decodes the edited prefix](../fuzz-format2/corpus.ts) and checks that an ID occurs twice. In seed 1, case 141 copies a voting close into a ballot slot. Both entries are after the lock and the credential replacement stays in place. The [duplicate ID rule](../../docs/spec/02-encoding.md#24-rows) predicts `row.duplicate` before the ballot or close bodies are checked.

The campaign reports two kinds of **profile priority** checks separately. The [guardian roster](../../docs/spec/09-guardians.md) fixes the sequence of commits, shares and finals. A critical entry of a different kind in one of those slots gives `row.unknown-critical` in the local [commit](../CeremonyCommit.lean), [share](../CeremonyShare.lean) and [final](../CeremonyFinal.lean) checks. A ceremony entry after the lock gives `lock.order` in the [lock check](../RollAmendment.lean). Try seed 1, cases 124 and 90 respectively. These expectations test the current reader’s order of checks. The draft does not settle the priority of all the faults caused by those edits.

| Seed, 300 cases each | Complete accepted reports | Predicted refusal codes | Profile priority checks | Multiple faults | Agreement only |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 21 | 268 | 8 | 3 | 0 |
| 2 | 21 | 269 | 8 | 2 | 0 |
| 3 | 21 | 269 | 7 | 3 | 0 |

### Which fault should the verifier report first?

Eight edits repeat an ID and disturb a credential replacement at position 8. The test independently decodes each changed prefix and checks which entries have a matching [attachment position](../../docs/spec/tally-wire.md#byte-layout). It checks that the refusal belongs to the resulting set of faults. Separately, it requires the exact first code under the local SVT1 profile. The table counts each such case once under **Multiple faults**.

The local profile checks ceremony slots and lock order first. It then scans the prefix in order, checking for an earlier occurrence of the ID before checking the attachment at each position. Each pair gives the seed and case number, so `2/141` means `--seed 2 --case 141`.

| Seed/case | Change and competing faults | First refusal in both builds |
| --- | --- | --- |
| 1/209, 2/90, 3/175, 3/260 | Copy the amendment into a ceremony slot. The copy precedes the lock and lacks an attachment. Position 8 repeats its ID. | [Ceremony replay](../../SafeVote/Format2/Ceremony.lean) expects a commit or final and reports `row.unknown-critical`. |
| 2/141 | Copy the amendment to position 7. Both entries name the same body digest, but only position 8 has an attachment. | The [prefix scan](../../SafeVote/Format2/RollPrefix.lean) reports `row.missing` at 7 before it sees the duplicate at 8. |
| 1/175, 1/294, 3/226 | Copy a ceremony final to position 8. It repeats an ID after the lock and leaves the replacement attachment on a different kind of entry. | The [lock check](../../SafeVote/Format2/LockedLog.lean) reports `lock.order` before the prefix scan. |

For a tie at position 8, compare `5/124` (an earlier ballot copied to 8, `row.duplicate`) with `8/192` (a later entry copied to 8, `encoding.shape` before the repeated ID). These regression checks pin local behavior. An exact prediction from the draft alone still needs two decisions.

1. Specify how [step 1](../../docs/spec/12-verification.md#122-verification-steps-and-the-claim-each-establishes) orders ID and attachment checks. Should a missing attachment at an earlier position win over a duplicate ID later in the log? Which code applies to an in-range attachment on a different entry type? The [isolated projection test](../RollAmendment.lean) expects `encoding.shape` for that attachment.
2. Decide how the local SVT1 reader fits the draft’s step order. The draft checks duplicates during decoding and lock order at step 6. Its [registry](../../docs/spec/12-verification.md#121-refusal-code-registry) assigns `row.unknown-critical` to an unrecognised type or version. Here the reader recognises `roll-amend` but encounters it in a ceremony slot. Specify whether these slot and lock checks may precede decoding faults, and which code applies to a known type in the wrong slot.

### Other bit flips

A damaged length can move every later frame. The test uses the original word boundary and the [field limits](../../docs/spec/tally-wire.md#local-bounds-and-verification) to predict an oversized entry (`5/187`) or a truncated frame within budget (`763/170`). An out-of-range replacement position gives `encoding.shape` (`15708/102`). The independent CBOR reader detects malformed prefix entries such as `392/187` and `591/136`.

When only a registration commitment or credential ID changes, the test rehashes the [roll leaves](../../docs/spec/05-roll-credentials.md#51-the-roll) and compares both trees with the original head (`32/272`, `roll.root`). Other edits, such as an in-bounds length that changes later field boundaries, can still require agreement only.

The Wasm test here runs in Node. [`make wasm-test`](../../wasm/README.md#try-it) runs 300 cases and separately exercises the browser workers in Chromium and WebKit.

## Other campaigns

Run `make fuzz` for longer campaigns. The [encoding](../fuzz_cbor.ts) and [witnessed log](../fuzz_log.ts) tests compare native Lean with separate TypeScript implementations. Each supports `--seed 3 --case 117` for a single replay.

The [receipt checks](../format2-receipt-cases.ts) derive trackers from signed ballot headers, then run the offline session against native Lean. Run them separately with `node tests/format2-receipt-cases.ts` after `make build`.

## Fresh elections

Run `make format2-recording-test` for Chromium and WebKit. Each election uses fresh keys and witnessed checkpoints. One voter casts, a second voter casts, then the first voter changes credentials and votes again. Only the last two ballots count. The test compares both verifiers with the expected totals and checks that a signed false total is refused, even in a tie or when both voters leave the contest blank.

Run `make -j3 recording-matrix` to exercise all 27 triples in Chromium. Set `SV_ENGINE=webkit` to run the same combinations in WebKit. Each letter represents a mark in casting order, with `y` for yes, `n` for no and `b` for blank. After building the workers, run one scenario with `SV_MARKS=byn node tests/generate-views.ts --fresh-recording`. The marks repeat while the keys and ballot randomness change.
