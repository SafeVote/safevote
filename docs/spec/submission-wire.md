# Checking a signed format 2 candidate

Run `make check-submission` to check the signed synthetic candidate, the state before credential reissue, the state after the slot was used, changed parts and size limits. The command accepts test elections only.

```sh
.lake/build/bin/safevote check-submission test PIN CODE < request.bin
```

Supply the independently obtained definition pin and election code as 64-digit hex strings. The first four input bytes give the length of the [SVA1 witnessed history](admission-wire.md), followed by that history and the exact SVB1 bytes returned by [private draft completion](../../SafeVote/Format2/PrivateDraft.lean). Never include signing keys, the seed, marks or opening values.

## Enroll test public keys

These three local commands accept only the literal mode `test`. A frame is a 32-bit big-endian length followed by that many bytes. The host samples a fresh 32-byte challenge. The four public keys, each 2,049 bytes, are ordered west voter, nonvoter, east voter and future replacement for the west voter. No two keys may share either component. This fixed rehearsal profile discloses the four public keys and their ordering to every participating device.

| Native command | Input frames in order | Successful JSON field |
| --- | --- | --- |
| `prepare-enrollment test` | Challenge and four public keys | `messages` containing four base64 transcripts |
| `check-enrollment test` | Device public key and one transcript of at most 8,300 bytes | `check` equal to `matched` |
| `verify-enrollment test` | Challenge, four public keys and four 3,405-byte signatures in the same order | `check` equal to `enrolled` |

[Lean](../../SafeVote/Format2/TestEnrollment.lean) encodes the transcript as deterministic CBOR of `["sv2/test-enrollment/v1", challenge, slot, keys]`. The slot is zero-based. The challenge and keys are byte strings. The device checks the canonical transcript and its own key in the selected slot before signing under the composite context `sv2/mldsa65-p384/test-enrollment`. No ballot or checkpoint uses this context.

The host must retain its own challenge and ordered keys through verification. An attempt ends on its first completion call. A successful result authorizes one local setup. Replaying the same public bytes through the stateless verifier still gives the same verdict. The host enforces single use in memory. This exchange does not bind an organizer-approved roster, election definition or device identity yet.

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

On success the JSON includes `check` set to `recorded`, the position, revision and tracker, the new root and the new SVA1 bytes as base64 `history`. [Witnessed.exactBytes and Recorded.appended](../../SafeVote/Format2/Recording.lean) relate those bytes to the submitted candidate and the new checkpoint. The [tests](../../tests/test_recording.ts) exercise two different positions and compare the entire packet against an independent encoding. This evidence establishes recording in that witnessed view. It cannot establish freshness, durable storage or final counting.

## One witnessed credential reissue

`propose-reissue test PIN CODE` takes three frames, the current SVA1, the signed roll amendment body and the new credential. Each starts with a four-byte big-endian length. The history limit is 16 MiB and the two other limits are 1 MiB each. `check-reissue test PIN CODE` additionally requires a raw signed note through EOF (at most 1 MiB).

[Lean](../../SafeVote/Format2/Reissue.lean) constructs the entry and checks the official signatures, current credential, new credential and account policy. The proposal returns `check` set to `reissue-candidate`, the prior root, the zero-based position, the handle, old and new credential digests, the effect and the base64 checkpoint. Confirmation returns `reissued`, the new root and base64 history in place of the checkpoint. Both paths use the original definition and election pins.

`Candidate.transition` proves that the rotation preserves the number of ballots already submitted and leaves other accounts unchanged. `preserved` proves that decoding the witnessed result recovers the original ballot bodies and roll, plus the appended change. Under the reissue policy, only `void-earlier` frees an occupied slot. A replacement vote advances the revision even when the earlier vote is void. The earlier receipt remains evidence of recording.

## Local test storage

[openRecordingStore](../../remote/format2/store.ts) creates a database exclusively when given an initial verified SVA1. Reopening requires the same definition pin and election code. The host snapshots the submitted bytes before doing asynchronous work.

1. Look for an exact recorded return. Recheck its original signed extension and return the same witnessed bytes on retry, even after the current head changes.
2. Otherwise check the expected size and root and ask Lean for a proposal. In a write transaction, recheck the head and reserve that one candidate. Ballots and reissues compete for the same position. An exact reissue retry must match both the signed body and the replacement credential. A different pending candidate blocks a competing writer.
3. Give the proposed text to the signing callback outside the transaction. After any interruption, `resume` rechecks the reserved ballot or reissue against the prior history and requests the same checkpoint. A refusal or missing witness leaves the reservation in place.
4. Lean checks the signed extension. One transaction stores the new SVA1 and the note for that slot. Concurrent identical requests return the first committed history even if another signature set was also valid.

This small synthetic store keeps every complete history. It assumes a single durable database, without rollback or cloning. No voter receipt UI, external archive, election clock or independent witness service is implied. [The Quint model](../../specs/README.md#format-2-recording) states the safety assumptions.

## Freeze before closing

Call `store.freeze(expected)` with the size and root the operator intends to close. Lean checks the current history. A write transaction then rechecks those bytes and refuses any pending reservation. If a new entry committed, refresh the head. If a witness is outstanding, finish that reservation before retrying. Do not discard it.

After a successful freeze, a new ballot or credential change fails with `recording-frozen`. An exact committed retry can still retrieve its original evidence. Freezing the same head again returns the same verified history, even after reopening SQLite. Send those bytes to the [close commands](tally-wire.md#from-witnessed-admissions-to-a-final-packet).

The [Quint model](../../specs/freeze.qnt) treats SQLite write transactions as atomic. The [store tests](../../tests/test_recording_store.ts) check a pending signature, a stale head, a competing signature after freeze, reopening and a valid new ballot after a zero-turnout freeze. The freeze does not enforce election time or detect a restored database. Use the [finalization journal](tally-wire.md#resume-a-frozen-election) to retain the subsequent signatures.

## Sign a test checkpoint

The [checkpoint coordinator](../../remote/format2/checkpoint-ports.ts) sends only
public bytes to [Lean](../../SafeVote/Format2/TestCheckpoint.lean). Both
commands take `test` as their only argument after the operation name.

1. `prepare-checkpoint` takes a frame of canonical checkpoint text and a
   32-bit signer count. Intake comes first, followed by the witnesses. Each
   signer contributes three frames containing the name, public key and
   eight-byte big-endian timestamp. Lean validates the roster, log origin
   and extension-free text and returns the exact signing inputs as base64
   strings in `messages`.
2. Each intake or witness callback receives a copy of its own message.
   It returns a signature without exporting its private key. The local
   [test adapter](../../remote/format2/checkpoint.ts) uses ephemeral keys.
   `finish-checkpoint` takes the same input followed by one framed signature
   per signer in the original order. Lean constructs the note and checks it
   against the intake and every requested witness. A successful response
   contains the base64 `note`. Neither operation accepts trailing bytes.

The caller must independently bind the proposed history and signer roster
to the election. The check cannot establish clock accuracy, independent
witness operation or persistent protection against rollback.
