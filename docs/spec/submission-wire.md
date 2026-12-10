# Checking a signed format 2 candidate

Run `make check-submission` to check the signed synthetic candidate, the state before credential reissue, the state after the slot was used, changed parts and size limits. The command accepts test elections only.

```sh
.lake/build/bin/safevote check-submission test PIN CODE < request.bin
```

Supply the independently obtained definition pin and election code as 64-digit hex strings. The first four input bytes give the length of the [SVA1 witnessed history](admission-wire.md), followed by that history and the exact SVB1 bytes returned by [private draft completion](../../SafeVote/Format2/PrivateDraft.lean). Never include signing keys, the seed, marks or opening values.

## SVB1

Integers are unsigned 32-bit big-endian. A frame is a length followed by exactly that many bytes. The signed candidate contains, in order,

1. The four ASCII bytes `SVB1`.
2. One framed canonical log entry.
3. The framed header and framed credential.
4. A part count followed by one frame per encrypted part, in header order.

The [reader](../../SafeVote/Format2/SubmissionWire.lean) requires exact EOF and uses the admission reader's ballot bounds. The prefix and candidate each have a 16 MiB wire limit. [Audit.fits](../../SafeVote/Format2/AuditReference.lean) also limits the projected audit payload to 4 MiB, 256 rows, 256 ballot bodies, 64 registrations and 4,096 parts across ballots. Passing these checks does not reserve space for later close or tally evidence.

## Result

[Lean](../../SafeVote/Format2/Submission.lean) authenticates the history and uses the same account transition as the public audit. The response names `check` as `candidate`, the prior checkpoint `root`, the proposed zero-based `position`, the ballot `revision` and its `tracker`. A refusal returns `refuse CODE` and exits with status 1.

**This is not a receipt.** The check establishes validity relative to the supplied history. It does not establish freshness, authorize a write, enforce the election clock, collect witness signatures or count a vote. An intake service must compare the expected head during the write, handle duplicate delivery and obtain verifiable evidence of recording. See the [cutover checklist](../open-work.md#replace-format-1).

## One witnessed append

`propose-recording test PIN CODE` accepts the same input as `check-submission`. The extra `checkpoint` field contains the exact base64-encoded checkpoint text to sign. Lean computes it from the original origin and all previous entries followed by the signed ballot entry. This test profile accepts no checkpoint extensions.

`check-recording test PIN CODE` takes a framed SVA1 history, a framed SVB1 return, then the raw signed note through EOF (at most 1 MiB). Lean reconstructs the entire next SVA1, checks its witness quorum and root, and compares the signed text with the proposal. It preserves prior attachments. The two pins must be obtained independently as before.

On success the JSON includes `check` set to `recorded`, the position, revision and tracker, the new root and the new SVA1 bytes as base64 `history`. [Recorded.exactBytes and Recorded.appended](../../SafeVote/Format2/Recording.lean) relate those bytes to the submitted candidate and the new checkpoint. The [tests](../../tests/test_recording.ts) exercise two different positions and compare the entire packet against an independent encoding. This evidence establishes recording in that witnessed view. It cannot establish freshness, durable storage or final counting.
