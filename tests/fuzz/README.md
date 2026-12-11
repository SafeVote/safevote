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

Across seeds 1, 2 and 3, each campaign of 300 cases produced 21 accepted reports and 279 independently predicted refusals. Native Lean and Lean/Wasm agreed on the exact result for every case.

### Which fault should the verifier report first?

[SVT1’s admission-prefix rule](../../docs/spec/tally-wire.md#structural-refusal-order-for-the-admission-prefix) orders structural errors by log position. At a given position, canonical decoding precedes the duplicate-ID check, which precedes checking the replacement attachment. Ceremony-slot and lock checks follow that scan. The [independent corpus reader](../fuzz-format2/corpus.ts) decodes the edited canonical entries and reads the sparse attachment positions from the packet. It finds the first repeated ID and the first entry with a missing or unexpected attachment, then compares those positions under the specified tie rule.

| Reproduce with seed/case | Edited prefix | Expected first refusal |
| --- | --- | --- |
| 1/209, 2/90, 3/175, 3/260 | An amendment copied into a ceremony slot has no attachment there. Its original ID repeats later. | `row.missing` |
| 2/141 | Position 7 now needs the amendment attached only at 8. | `row.missing` |
| 1/175, 1/294, 3/226 | The ceremony final copied into position 8 repeats an earlier ID and leaves an amendment attached to the wrong type at 8. | `row.duplicate` |
| 5/124 | An earlier ballot copied to 8 repeats its ID at the position with the stray attachment. | `row.duplicate` |
| 8/192 | A later entry copied to 8 has a stray attachment at 8. Its ID repeats farther along. | `encoding.shape` |

An unchanged lock ID copied into a second position also gives `row.duplicate` at the repeated ID (case 58). The verifier carries the successful projection forward as checked evidence so authentication can use the same scan.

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
