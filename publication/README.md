# Publishing evidence commitments

This directory puts a small public value in places SafeVote does not control, and lets anyone check later that the value is still there. It publishes the digests the verified pipeline already produces. It never sees a ballot, a roll, a receipt or a key.

**Status.** A research prototype with two local targets and a command line. Nothing calls it yet. The public-ledger target is a typed sketch with no implementation. Use synthetic data.

## What an anchor can and cannot tell you

An anchor corroborates that one digest existed at one target by some time. It cannot establish eligibility, completeness or availability. This matches the [assurance notes](../docs/assurance.md) and the [publication boundary](../docs/hosting.md#future-publication-boundary).

- A published digest does not make the election record available. Keep the record in independent archives.
- A digest of an incomplete board is still a valid digest. Witnesses and saved receipts address completeness.
- The publication time on a local target is the publisher's own clock. Only a target the publisher cannot rewrite gives that time meaning to a third party.
- A failed or missing publication never changes a count, a receipt or a close.
- Two different `final` commitments for one election are evidence of equivocation. Preserve both. The targets record what they are given and do not arbitrate.

## What is published

One [commitment](commitment.ts) names an election, a stage and one existing 32-byte digest.

| Stage | Digest published | Produced by |
| --- | --- | --- |
| `opened` | The election pin, which binds the configuration and roll digest | [Wire profile](../docs/box-wire.md) |
| `checkpoint` | The message the witnesses signed for a live statement, with the retained count as `position` | [Witness state](../remote/witness-state.ts) and [live recovery](../docs/recovery.md) |
| `final` | The `commitment` in the `safevote-final-1` manifest | [Commitment builder](../deploy/commitment.ts) and [release utility](../deploy/release.ts) |

The canonical encoding is exactly 92 bytes:

```text
UTF8("SafeVote/publication-1") || 0x00 || stage || pin || position || digest
                                          1 byte   32     4 bytes BE  32
stage: 1 opened, 2 checkpoint, 3 final
```

The **anchor** is SHA-256 over those bytes. It is the single value a target carries. Publication time is not part of the commitment, so independent publishers derive the same anchor.

Nothing published can hold a voter identity, a key-to-identity mapping or a choice. The `Commitment` type has only a format literal, a stage, two branded digests and a bounded integer. At runtime `parseCommitment` accepts a plain object with exactly those five keys and rejects anything else, including one extra property. Every publisher and verifier calls it. Receipts and stored files are checked the same way and must match one canonical spelling byte for byte.

Timing is still visible. A checkpoint shows how many returns were retained by a given time. The current public record already exposes that. Review it for small cohorts.

## Interfaces

[target.ts](target.ts) defines the boundary.

- `Publisher.publish(commitment)` returns a `PublicationReceipt`: target kind, location, anchor, the target's publication time and a target-specific reference. Publishing the same commitment again returns the same entry.
- `PublicationVerifier.verify(commitment, receipt)` confirms the target still shows exactly that commitment. It returns `{ ok: false, reason }` for an evidence problem and does not throw.
- [`MultiPublisher`](multi.ts) offers one commitment to several targets and reports a result per target. Use it by default. The caller decides how many receipts are enough.

| Target | Layout | Detects |
| --- | --- | --- |
| [`FileLog`](file-log.ts) | One NDJSON file. Each line holds its index, the previous line's hash and its own hash. Appends are synchronized. | An edited, removed or reordered line from the chain alone. Lines cut from the end only against a receipt or a remembered `head()`. |
| [`StaticDirectory`](static-directory.ts) | `index.json` and one immutable file per commitment under `commitments/PIN/`. Copy it to any static host or object store. | A changed or missing record, and a reordered, shortened or damaged index. `list()` also finds a record the index omits. |

Keep receipts somewhere other than the target they describe. Someone who can rewrite a whole log can produce a new valid chain. A receipt held elsewhere exposes it.

## Command line

Run from the repository root with Node 24.12 or later. No packages are needed.

```sh
node publication/cli.ts publish opened PIN log:anchors.ndjson dir:public-anchors
node publication/cli.ts publish checkpoint CERTIFICATE_JSON log:anchors.ndjson dir:public-anchors
node publication/cli.ts publish final MANIFEST_JSON log:anchors.ndjson dir:public-anchors > report.json
node publication/cli.ts verify report.json
node publication/cli.ts verify report.json dir:/path/to/downloaded-mirror
node publication/cli.ts list log:anchors.ndjson
```

`MANIFEST_JSON` is the saved output of `node deploy/release.ts`. `CERTIFICATE_JSON` is a checkpoint certificate or a bare live statement. The command checks its shape only, so verify the witness quorum first with `node deploy/recovery.ts verify`. `publish` prints a report with one result per target and exits with status 1 if any target failed. `verify` exits with status 1 unless every receipt checks.

Test with `node publication/test.ts`. It covers round trips on both targets, an edited, removed, reordered and truncated log, the equivalent directory changes, a fan-out with failing targets and rejection of every payload that is not the fixed public shape.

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

Costs and risks to settle before writing an adapter:

- **Finality and reorganization.** Announce a confirmation depth or finality rule per chain before opening. A receipt written before finality is provisional and must be re-checked. Say what happens when finality stalls.
- **Key custody.** The posting account needs a funded key. Give it no other authority and keep it away from intake, witness and guardian systems. A stolen key can post junk or spend the balance. It cannot change a commitment, because verification starts from the election's own digests.
- **Chain longevity.** A chain can fork, change its rules or lose its history. Anchor in several independent places and keep the complete evidence in ordinary archives.
- **Privacy of timing.** Each transaction is public, timestamped and linkable to the posting account. Publish on a fixed schedule rather than per return.
- **Fees and outages.** The publisher pays. Voters never need a wallet. A congested or unavailable chain delays corroboration and must not delay a close.
- **Conflicting anchors.** Presence on a chain is not agreement. Decide the conflict rule before giving any chain authority.

Choices, ballots and rolls never go on chain. A chain is permanent and public, while ballot secrecy depends on cryptographic assumptions that can weaken over decades. A hash of a low-entropy value such as a choice can be reversed by enumeration. The chain adds nothing to eligibility or counting, which the offline verifier already checks from the record.

## Proposed connection to close and release

These are proposals. No existing file calls this directory today.

| Moment | Proposed call site | Commitment |
| --- | --- | --- |
| Election opened | After `provision` in [deploy/worker.ts](../deploy/worker.ts) for the hosted path, and after `setup` or `configure` returns the pin in [remote/cli.ts](../remote/cli.ts) | `fromElectionPin(pin)` |
| Live checkpoint | After `verifyCheckpoint` succeeds in the `verify` mode of [deploy/recovery.ts](../deploy/recovery.ts) | `fromLiveStatement(certificate[0])` |
| Final close, hosted | After `release()` in [deploy/release.ts](../deploy/release.ts) returns the manifest from `finalCommitment` and links `result.ndjson` | `fromFinalManifest(manifest)` |
| Final close, local | After `publish()` in [remote/operations.ts](../remote/operations.ts) links `result.ndjson`. It returns a recount summary, so call `finalCommitment(pin, file, summary.close)` from [deploy/commitment.ts](../deploy/commitment.ts) first | `fromFinalManifest(manifest)` |

Run publication as a separate step or process with its own credentials. The release utility deliberately has no network, database or signing role, and should keep that property: it prints the manifest, and the publisher consumes it. Report a publication failure and retry it. Never let it undo or block a verified release.
