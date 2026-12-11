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

**Multiple faults.** Eight edits repeat an ID and disturb a credential replacement. The test decodes the edited entries, finds the repeated ID and compares the amendment positions with the [attachment position](../../docs/spec/tally-wire.md#byte-layout). It requires both builds to return exactly the same refusal and checks that the code describes one of the faults found.

- Five edits copy an amendment. Its body hashes to both entries’ digests, but the attachment still names only the original position. Seed 2, case 141 permits only `row.duplicate` or `row.missing`. Four copies also land in a ceremony slot before the [lock](../../docs/spec/07-log.md#71-entries-and-the-merkle-tree), adding `lock.order` and the profile’s `row.unknown-critical` to the alternatives.
- Three edits overwrite the amendment. No remaining entry names the attachment’s digest. The test allows `row.duplicate` or the local [projection check](../RollAmendment.lean)’s `encoding.shape` for an attachment on another kind of entry. All three edits also put a ceremony entry after the lock, so `lock.order` applies too. Try seed 1, case 175.

[Chapter 12](../../docs/spec/12-verification.md#122-verification-steps-and-the-claim-each-establishes) puts missing bodies and duplicate IDs in the same step. It leaves their relative priority open. The SVT1 layout specifies errors for duplicate, decreasing or out-of-range positions, but leaves the code for an attachment on a different entry type open. Other seeds can still generate agreement-only cases, for example a bit flip outside a classified frame payload.

The Wasm test here runs in Node. [`make wasm-test`](../../wasm/README.md#try-it) runs 300 cases and separately exercises the browser workers in Chromium and WebKit.

## Other campaigns

Run `make fuzz` for longer campaigns. The [encoding](../fuzz_cbor.ts) and [witnessed log](../fuzz_log.ts) tests compare native Lean with separate TypeScript implementations. Each supports `--seed 3 --case 117` for a single replay.

The [receipt checks](../format2-receipt-cases.ts) derive trackers from signed ballot headers, then run the offline session against native Lean. Run them separately with `node tests/format2-receipt-cases.ts` after `make build`.

## Fresh elections

Run `make format2-recording-test` for Chromium and WebKit. Each election uses fresh keys and witnessed checkpoints. One voter casts, a second voter casts, then the first voter changes credentials and votes again. Only the last two ballots count. The test compares both verifiers with the expected totals and checks that a signed false total is refused, even in a tie or when both voters leave the contest blank.

Run `make -j3 recording-matrix` to exercise all 27 triples in Chromium. Set `SV_ENGINE=webkit` to run the same combinations in WebKit. Each letter represents a mark in casting order, with `y` for yes, `n` for no and `b` for blank. After building the workers, run one scenario with `SV_MARKS=byn node tests/generate-views.ts --fresh-recording`. The marks repeat while the keys and ballot randomness change.
