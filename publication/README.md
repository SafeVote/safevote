# Check a published election result

A reviewer can confirm that a local log and a static directory both contain a fingerprint of the exact Format 2 result they approved. Voting and counting work independently of these copies. This experiment runs after closing and uses local files only.

## Try it

Run `make publication-test` to create temporary targets, publish a signed test result, retry it, verify both copies and exercise changed files and partial failure. The test cleans up its temporary directory.

For a result from the [single-question poll](../docs/organizer.md#check-an-archived-result-after-database-loss), keep the signed `result.svt`, a trusted reviewer's `summary.txt`, the definition pin in `PIN` and the election code in `CODE`. Use a fresh directory for the targets. Run from the repository root.

```sh
make poll-cli
node publication/cli.ts publish "$PIN" "$CODE" summary.txt result.svt log:results.ndjson dir:mirror > report.json
node publication/cli.ts verify "$PIN" "$CODE" summary.txt result.svt report.json log:results.ndjson dir:mirror
node publication/cli.ts list log:results.ndjson
node publication/cli.ts list dir:mirror
```

Keep the report separately from both targets. It contains the public commitment, the anchor and each target's receipt or failure. It also includes local paths. For verification, supply one path per successful receipt, in report order. An independently obtained copy of the same kind works. The command reads only the locations you supply. A partial publication returns a nonzero exit status and preserves the successful receipts. Retry with the same inputs. A target that already holds the anchor returns its original receipt.

## What a reviewer checks

1. The [command](cli.ts) reads the retained summary and signed record and supplies both original identifiers to [archive recovery](../remote/format2/poll-archive.ts). Lean checks the signed election against the approved pre-close size and root. The archive check also binds the exact signed record bytes to the summary.
2. [The commitment](commitment.ts) contains `format` set to `safevote-final-2`, the definition pin, the election code and the SHA-256 of the exact summary including its final newline. The three digests use lowercase hexadecimal in JSON.
3. The anchor is SHA-256 over the following 113 bytes. Each digest contributes 32 raw bytes. The text prefix ends with one zero byte.

```text
UTF8("SafeVote/final-2") || 0x00 || definition || election || SHA256(summary file)
```

4. The [file log](file-log.ts) links each entry to the previous entry by hash. An earlier receipt or remembered head can expose a missing suffix. The [static directory](static-directory.ts) stores an index and a file at `commitments/ELECTION/ANCHOR.json`. Listing the directory checks the files against the index.

The low-level storage adapters check the public shape and integrity of entries. Use the verification command to link an entry to a verified result. Listing a target alone gives no assurance about the election. Two directories on one machine share a failure mode. Their clocks cannot establish an independent publication time. A conflicting anchor warrants investigation. Preserve both signed records and [compare the histories](../docs/spec/tally-wire.md#compare-two-completed-records), since refreshed witness signatures can change the bytes of a valid record.

Keep independently controlled copies of the complete evidence. A fingerprint cannot restore lost ballots or establish that every eligible return reached the service. See [publication and privacy requirements](../docs/publication-evidence.md).

## Publish and witness a local tiled log

A local publisher can make each accepted log entry available in the [Format 2 static layout](../docs/spec/07-log.md#76-static-layout). Give `openTiledLog` a public directory for one election log, a private SQLite journal, the log origin and its checkpoint signing callback. Supply that directory as the `log/` directory in the static export. `append(expectedSize, entry)` returns the signed head for that entry. Positions start at zero. Retrying an entry at the same position returns its saved checkpoint. A different entry at an occupied position is refused. [Publisher](tiled-log.ts)

The publisher reserves the entry before calling a signer. Lean checks the last published root and builds the changed tiles, entry bundle and proposed checkpoint. The host installs immutable files, obtains a signed note, saves it in the journal and atomically replaces `checkpoint`. Call `resume()` after interruption to finish the reserved operation. Simultaneous writers that cannot acquire SQLite's write lock can retry. Give the operator exclusive control over its filesystem and keep the journal outside the public tree. [Tile construction](../SafeVote/Log/Publish.lean)

The callback receives the exact checkpoint text and a function that returns a consistency proof for a previous size. Use the configured signing policy to authenticate the complete note before returning it. The [offline witness](checkpoint-witness.ts) uses the existing Format 2 test signing ports. It authenticates the intake signature, checks the proof from its last released size and cosigns. Keep its store and monotone checkpoint under separate custody. After a restart, `lastSize()` gives the released cursor and `resume()` recovers the authorized note if its reply was lost. Rewinding both stores together defeats that custody assumption. [Integrated signing example](../tests/test_tiled_log.ts)

Run `make publication-test` to compare every signed head through the first tile rollover with an independent rebuild and to exercise witness restart and conflicting proposals. [Witness tests](../tests/test_checkpoint_witness.ts)

## Add a target

1. Create one file here. Define a receipt type extending `PublicationReceipt` with the reference an auditor needs, and a parser that accepts exactly those fields.
2. Implement `Publisher`. Call `parseCommitment` first and send only `anchorOf(commitment)` or the canonical encoding. Make a retry return the existing entry.
3. Implement `PublicationVerifier` against evidence the auditor obtains independently. Return a reason code for every mismatch.
4. Add tamper cases to [the test](test.ts) and a target prefix to [the command line](cli.ts).

Keep credentials, endpoints and SDKs inside the target. Do not import a target from the verifier, intake, witness or guardian code.

## Public ledger target

**Not implemented.** [ledger.ts](ledger.ts) declares types only. It has no SDK, no network code and no account handling. The [evidence analysis](../docs/publication-evidence.md#bitcoin-ethereum-solana-or-several) compares candidate chains.

| Question | Intended answer |
| --- | --- |
| What goes on chain? | One 32-byte anchor per commitment. Nothing else. |
| What does the receipt hold? | Chain identifier, transaction identifier, block height and hash, and the finality the publisher observed. |
| How does an auditor check inclusion without trusting SafeVote? | Recompute the anchor from the public commitment. Obtain the transaction and block from a source they choose. Check that the transaction carries the anchor, that the block is in the chain selected by their own trust anchor, and that it meets the finality rule announced before opening. An RPC answer accepted directly means trusting that node. |

Settle these questions before writing an adapter.

- **Finality and reorganization.** Announce a confirmation depth or finality rule per chain before opening. A receipt written before finality is provisional and must be re-checked. Say what happens when finality stalls.
- **Key custody.** The posting account needs a funded key. Give it no other authority and keep it away from intake, witness and guardian systems. A stolen key can post junk or spend the balance. It cannot change a commitment, because verification starts from the election's own digests.
- **Chain longevity.** A chain can fork, change its rules or lose its history. Anchor in several independent places and keep the complete evidence in ordinary archives.
- **Privacy of timing.** Each transaction is public, timestamped and linkable to the posting account. Publish on a fixed schedule rather than per return.
- **Fees and outages.** The publisher pays. Voters never need a wallet. A congested or unavailable chain delays corroboration and must not delay a close.
- **Conflicting anchors.** Presence on a chain is not agreement. Decide the conflict rule before giving any chain authority.

Choices, ballots and rolls never go on chain. A chain is permanent and public, while ballot secrecy depends on cryptographic assumptions that can weaken over decades. A hash of a low-entropy value such as a choice can be reversed by enumeration. The chain adds nothing to eligibility or counting, which the offline verifier already checks from the record.
