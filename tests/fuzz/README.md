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

| Seed, 300 cases each | Complete accepted reports | Predicted refusal codes | Additional profile priority checks | Refusal agreement only |
| --- | ---: | ---: | ---: | ---: |
| 1 | 21 | 268 | 8 | 3 |
| 2 | 21 | 269 | 8 | 2 |
| 3 | 21 | 269 | 7 | 3 |

Every agreement-only edit in these runs moves or overwrites a credential replacement. Its attachment still names the original log position. For example, seed 2, case 141 copies the replacement to an earlier slot without a matching attachment and repeats its ID. Both builds must refuse with the same code. They share the same Lean rules, so their agreement cannot decide which error should come first.

The Wasm test here runs in Node. [`make wasm-test`](../../wasm/README.md#try-it) runs 300 cases and separately exercises the browser workers in Chromium and WebKit.

## Other campaigns

Run `make fuzz` for longer campaigns. The [encoding](../fuzz_cbor.ts) and [witnessed log](../fuzz_log.ts) tests compare native Lean with separate TypeScript implementations. Each supports `--seed 3 --case 117` for a single replay.

The [receipt checks](../format2-receipt-cases.ts) derive trackers from signed ballot headers, then run the offline session against native Lean. Run them separately with `node tests/format2-receipt-cases.ts` after `make build`.

## Fresh elections

Run `make format2-recording-test` for Chromium and WebKit. Each election uses fresh keys and witnessed checkpoints. One voter casts, a second voter casts, then the first voter changes credentials and votes again. Only the last two ballots count. The test compares both verifiers with the expected totals and checks that a signed false total is refused, even in a tie or when both voters leave the contest blank.

Run `make -j3 recording-matrix` to exercise all 27 triples in Chromium. Set `SV_ENGINE=webkit` to run the same combinations in WebKit. Each letter represents a mark in casting order, with `y` for yes, `n` for no and `b` for blank. After building the workers, run one scenario with `SV_MARKS=byn node tests/generate-views.ts --fresh-recording`. The marks repeat while the keys and ballot randomness change.
