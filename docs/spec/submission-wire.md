# Checking a signed format 2 candidate

Run `make check-submission` to check the signed synthetic candidate, the state before credential reissue, the state after the slot was used, changed parts and size limits. The command accepts test elections only.

```sh
.lake/build/bin/safevote check-submission test PIN CODE < request.bin
```

Supply the independently obtained definition pin and election code as 64-digit hex strings. The first four input bytes give the length of the [SVA1 witnessed history](admission-wire.md), followed by that history and the exact SVB1 bytes returned by [private draft completion](../../SafeVote/Format2/PrivateDraft.lean). Never include signing keys, the seed, marks or opening values.

## Enroll test public keys

These four local commands accept only the literal mode `test`. A frame is a 32-bit big-endian length followed by that many bytes. **Every request starts with three separate 32-byte frames**, in order, for the definition pin, roll head digest and election code. The TypeScript host accepts these as `EnrollmentScope` fields `definition`, `roll` and `code`, each exactly 64 lowercase hexadecimal digits. The native input carries the decoded bytes.

The host samples a fresh 32-byte challenge. The four public keys, each 2,049 bytes, are ordered first voter, nonvoter, second voter and future replacement for the first voter. No two keys may share either component. This fixed rehearsal profile discloses the four public keys and their ordering to every participating device.

| Native command | Frames after the three scope frames, in order | Successful JSON field |
| --- | --- | --- |
| `prepare-enrollment test` | Challenge and four public keys | `messages` containing four base64 transcripts |
| `check-enrollment test` | Device public key and one transcript of at most 8,500 bytes | `check` equal to `matched` |
| `verify-enrollment-part test` | Device public key, its exact transcript of at most 8,500 bytes and one 3,405-byte signature | `check` equal to `verified` |
| `verify-enrollment test` | Challenge, four public keys and four 3,405-byte signatures in the same order | `check` equal to `enrolled` |

[Lean](../../SafeVote/Format2/TestEnrollment.lean) encodes each transcript as deterministic CBOR of `["sv2/test-enrollment/v2", definition, roll, code, challenge, slot, keys]`. The three digests, challenge and individual keys are byte strings. The slot is a zero-based unsigned integer. The device checks the canonical transcript against its expected scope and its own key in the selected slot before signing under the composite context `sv2/mldsa65-p384/test-enrollment`. No ballot or checkpoint uses this context.

The [interruption rehearsal](roster-recovery.md#resume-between-device-signatures) reconstructs each transcript from the original challenge and ordered keys. It uses `verify-enrollment-part` before saving a reply and again when resuming. A valid individual signature does not establish that the challenge is current or that the other devices signed. Setup still requires the complete proof.

Before releasing the four messages to devices, the supervised organizer [claims the challenge](../../remote/organizer/approval-store.ts) in its private approval journal. A single SQLite transaction requires an exact approved proposal, registrar and scope. It refuses an already used challenge, a second claim for the election code even under a different proposal ID, or an election already bound to a poll. The approval can be read again. The claim cannot be undone after an interrupted signing round. A journal from before version 4 has no evidence that an existing approval is unused, so its existing rows cannot authorize enrollment. New elections can still be staged. The unsupervised developer demo explicitly uses only an in-process guard.

The host retains the scope, challenge and ordered keys through verification. The first completion call ends the attempt even on failure. A successful result yields a process-local receipt for one setup under that exact scope. Trying a different scope consumes the receipt and fails. Replaying the same public bytes through the stateless verifier still gives the same verdict. Callers must independently authenticate the expected scope. The exchange alone cannot establish organizer approval or device identity.

### Registrar approval before enrollment

Only the [signed roster rehearsal](../organizer.md#sign-the-voter-list-and-election-together) requires a detached signature. The organizer independently pins the registrar public key, external election reference, roster file digest and current revision before review. The dashboard approval supplies the definition pin, roll head digest and election code. The generated roster and digest-only `--roster` modes still require dashboard approval and a one-use enrollment claim.

These two [Lean commands](../../SafeVote/Format2/RosterApproval.lean) read fixed-width bytes from standard input **without length prefixes**. All integers are unsigned 64-bit big-endian values. Times are Unix seconds.

| Native command | Exact input in order |
| --- | --- |
| `prepare-roster-approval test` | 208 bytes. Six raw 32-byte fields (Ed25519 public key, election reference, roster SHA-256, definition pin, roll head digest, election code), then revision and issue time. |
| `verify-roster-approval test` | 280 bytes. The same 208 bytes, then the verifier’s current time and the raw 64-byte Ed25519 signature. |

On success, both commands return a JSON object with numeric `expires` and base64 `statement`. Sign the decoded statement exactly, including the final LF. Its first line is `safevote-test-roster-approval-v1`. Each following line contains a field name, one ASCII space, its value and LF. The order is `issuer`, `reference`, `revision`, `roster`, `definition`, `roll`, `election`, `issued`, `expires`. Encode each 32-byte field as 64 lowercase hexadecimal digits and each integer as decimal without leading zeros. [Independent test vectors](../../tests/test_roster_approval_cli.ts) construct these bytes directly.

Revision must be positive. Both revision and `expires = issued + 900` must fit in 53 bits. The CLI prints `refuse invalid-wire` for a wrong length or an out-of-range revision or issue time. Verification requires `issued ≤ now < expires` (`refuse roster.time`) and a valid signature (`refuse roster.signature`).

The verifier is stateless. The organizer checks the time again under the SQLite writer lock before claiming enrollment. Version 5 of the journal commits the signed statement, signature and challenge together. The revision must exceed every consumed revision for that issuer and reference in the journal, even across different rolls. The 900-second window applies to the registrar approval at claim time. It neither expires the device challenge nor reopens a consumed claim. This local policy leaves the public election record unchanged.

## Review and sign a test election

[Setup](../../SafeVote/Format2/SetupCommand.lean) accepts one test-only yes/no contest in one ward. All four commands start with the same proposal. Each field has its own unsigned 32-bit big-endian byte length followed by the payload. Supply the frames in this order.

1. Title and question in UTF-8, each at most 256 bytes. Neither may be blank or contain ASCII control characters.
2. **One mandatory frame immediately after the question.** It selects the timing and ballot credential policy. Use one of the four encodings below, including the length word.
3. A 32-byte roll salt, then three pairs of 32-byte voter handle and ballot style (`east` or `west`) in strictly increasing handle order. The [local host](../../remote/format2/enrollment.ts) draws fresh random handles and salt. Each handle is public and must never contain identifying information.
4. Thirteen authority public keys. Supply issuer and reviewer pairs, intake row key, witness pair, election authority pair, then east and west guardian pairs. A pair is a 2,049-byte row key followed by a 2,097-byte record key.
5. Four 2,049-byte voter public keys in enrollment order. Only the first three enter the initial roll.

| Timing | Ballot credential policy | Length word in hex | Payload in order |
| --- | --- | --- | --- |
| Manual | Hybrid | `00 00 00 01` | `00` |
| Scheduled | Hybrid | `00 00 00 21` | `01`, `opens`, `closes`, `publicUntil`, `archiveUntil` |
| Manual | Mixed test | `00 00 00 01` | `80` |
| Scheduled | Mixed test | `00 00 00 21` | `81`, `opens`, `closes`, `publicUntil`, `archiveUntil` |

The first payload byte is shown in hex. Each scheduled time is an unsigned 64-bit big-endian Unix second. The times start at payload offsets 1, 9, 17 and 25, with no inner framing. They must satisfy `20 < opens < closes ≤ publicUntil ≤ archiveUntil ≤ 9007199254740991`, or setup returns `definition.invalid`. Omitting the frame, using an unknown tag, giving the wrong length for the tag, truncating the request or adding trailing bytes gives `invalid-wire`. A frame over its cap, including timing payloads over 33 bytes, or a request over 1,295,024 bytes gives `limits.exceeded`. [Setup reader](../../SafeVote/Format2/SetupCommand.lean) · [Signed schedule fields](04-definition-policy.md#test-poll-schedules)

In a TypeScript proposal, omit `schedule` for manual timing and omit `ballotProfile` for the original hybrid policy. Set `ballotProfile: "mixed-test"` to authorize both ballot credential types. The host accepts only this explicit profile and fixes its relying party to `vote.example.test`. [Proposal framing](../../remote/format2/setup.ts) · [Profile selector](../../remote/format2/ballot-profile.ts)

The mixed definition sets the allowed credential list to `["voter-hybrid","webauthn-es256"]` in that order. Its top-level external IDs contain exactly the following relying-party marker.

```json
[["other","urn:safevote:ballot-rp:v1:sha256:c4b4b1ed6a92a46407ea2d85049794adf50cd00a319acec92380b416714a0a6e"]]
```

The digest is SHA-256 of the deterministic CBOR encoding of `["sv2/ballot-rp",1,"webauthn-es256","vote.example.test","https://vote.example.test"]`. The hybrid definition allows only `["voter-hybrid"]` and has empty external IDs. [Definition encoder](../../SafeVote/Format2/TestDefinition.lean) · [Relying-party policy](../../SafeVote/Format2/WebAuthnPolicy.lean)

Both profiles enroll the same four hybrid keys and require the same four possession signatures. With identical roster and keys, selecting the mixed policy preserves the roll head digest and changes the definition pin and election code. The devices must approve that new scope. The Lean fixture checks the exact definition bytes and all four credentials. The host test verifies the witnessed roll and rejects a profile switch in either direction before an authority signs. [Lean known-answer test](../../tests/TestSetup.lean) · [Signed setup tests](../../tests/test_setup.ts)

`review-test test` accepts exactly that proposal and returns only `definition`, `roll` and `election` as lowercase hex. The last field is the election code. Use all three for [enrollment](#enroll-test-public-keys).

`prepare-test test` appends the framed challenge and four framed possession signatures to the proposal. Lean rebuilds the definition, roll head and election code and verifies the signatures against those values before returning any authority requests. The [host](../../remote/format2/setup.ts) checks the role and kind of each request before signing.

`propose-test test PIN CODE` takes the same input followed by the ten framed authority signatures in request order. It returns the checkpoint text. `finish-test test PIN CODE` additionally takes the framed signed checkpoint note and returns the witnessed history, public credential assignments and a separate signed replacement. Both commands recheck enrollment and refuse a mismatch between the reconstructed pins and `PIN CODE` with `setup.pins`. The synthetic host still arranges the replacement in advance. No registration in this exercise establishes real voter eligibility.

### Open election setup

Use `review-open-test`, `prepare-open-test`, `propose-open-test` and `finish-open-test` with the corresponding proposal frames and arguments above. The command selects an open count. Only the manual hybrid frame is accepted. The definition fixes a two-option city measure with the `city-mix` shuffle group, the `tw-rows` shuffle and no write-ins. The [organizer](../organizer.md#set-up-an-election-with-an-open-count) approves the resulting definition, roster and election code.

`verify-open-admissions test PIN CODE` takes the unframed SVA1 history and reports the witnessed `size` and `root`. The [open admission reader](../../SafeVote/Format2/OpenAdmission.lean) accepts unamended histories with at least one open contest. It verifies the ordered roll, key replacements and signed ballots before returning the checkpoint.

## Prepare component signatures

The synthetic key holder calls `safevote signing-input test KIND ROLE PIN` with the exact public message on stdin. [Lean](../../SafeVote/Format2/SigningInput.lean) selects the verification context. A caller cannot supply a context or an already hashed representative.

| Kind | Role | Pin supplied independently of the message |
| --- | --- | --- |
| `row` | `ceremony-commit`, `ceremony-share` | Definition digest |
| `record` | `ceremony-final`, `lock` | Definition digest |
| `row` | `ballot-header`, `roll-amend`, `decision` | Election code |
| `row` | `mix-row`, `open-row`, `ballots-row` | Election code |
| `record` | `definition-amend`, `close-row`, `count-row` | Election code |
| `row` | `enrollment` | `-` after the device checks the three pins and its own key |
| `checkpoint` | `checkpoint` | `-` after the coordinator checks the proposed checkpoint and roster |

A digest or code is 64 lowercase hex digits. For the first two rows Lean derives the definition context from the digest. [Row validation](../../SafeVote/Format2/SigningRow.lean) checks the exact domain, scope, role, version and canonical statement shape up to 16 MiB. Enrollment and checkpoint messages have separate 8,500 and 600 byte limits.

Success prints one LF-terminated line `ok REPRESENTATIVE ML_CONTEXT SLH_CONTEXT`. Each field is lowercase hex except that the last is `-` for a two-component signature. Every component signs the same representative. The [host](../../remote/format2/composite.ts) uses the returned contexts for ML-DSA and, for records, SLH-DSA. P-384 uses SHA-384 and fixed-width signatures. A refusal or a malformed reply stops signing. The host still restricts each individual key to its assigned operations. Acceptance of a well-formed statement alone gives no authority to sign it.

## Check an original device assignment

The [voter terminal](../organizer.md#let-the-second-voter-hold-the-signing-key) checks the complete assignment against its separate digest and the approved election before it commits the device to a handle. It passes four length-prefixed frames to `safevote check-device-assignment test PIN CODE` on standard input. Each length is an unsigned 32-bit big-endian byte count.

| Frame in order | Size |
| --- | --- |
| [Witnessed voting history](admission-wire.md) | Up to 16 MiB |
| Voter handle | 32 bytes |
| Credential body | Up to 1 MiB |
| Local device public key | 2,049 bytes |

Lean verifies the history under both pins and checks [authorization](../../SafeVote/Format2/AuthenticatedDraft.lean) for this handle and credential at that point. It requires the original registration, an unchanged credential for that voter and the device’s own key. Changes to another voter’s credential may appear in the history. Success returns `{"check":"assigned"}`. A refusal leaves the device available for another attempt with the correct assignment.

This check applies to enrollment. Before signing, the voter terminal checks the history again against the ballot the voter reviewed. Independent evidence of the latest checkpoint remains an [open requirement](../open-work.md#interfaces).

## Prepare a test device ballot signature

After enrollment the [test roll](../../remote/format2/enrollment.ts) activates each signing device once with the enrolled election code and a 32-byte handle from the approved proposal. The primary device and its replacement use the first registration’s handle with different keys. The other participating device uses the third registration’s handle. The nonvoting device closes after enrollment.

The [device process](../../remote/format2/device-child.ts) uses `safevote device-signing-input test CODE` for ballots. `CODE` is the election code as 64 lowercase hexadecimal digits. The [signing adapter](../../remote/format2/composite.ts) concatenates three raw values on stdin without length prefixes or separators.

| Field | Bytes | Source |
| --- | ---: | --- |
| Handle | 32 | The device’s fixed registration handle |
| Public key | 2,049 | The device’s own [hybrid public key](05-roll-credentials.md#the-registry), 1,952 bytes of ML-DSA-65 followed by a 97-byte uncompressed P-384 point |
| Statement | 1–1,048,576 | All remaining bytes through EOF, exactly the version-one [ballot header signing input](../../SafeVote/Format2/BallotHeader.lean) |

[Lean](../../SafeVote/Format2/SigningRow.lean) reconstructs the signing input under `CODE` and requires an exact byte match. The header must name the supplied handle. Its credential ID must equal SHA-256 of the canonical CBOR encoding of `["voter-hybrid", publicKey, []]`, where `publicKey` is a byte string. The general `signing-input test row ballot-header CODE` command checks the row and election scope alone and cannot substitute for this device check.

Success prints `ok REPRESENTATIVE ML_CONTEXT -` followed by LF. The representative uses the context `sv2/mldsa65-p384/ballot-header` and the statement alone. The leading handle and key constrain the check and are never prepended to the signed message. A bad code, length or statement gives `refuse signing.input`. A wrong mode or argument count gives `refuse invalid-arguments`. Neither command receives a private key.

## SVB1

Integers are unsigned 32-bit big-endian. A frame is a length followed by exactly that many bytes. The signed candidate contains, in order,

1. The four ASCII bytes `SVB1`.
2. One framed canonical log entry.
3. The framed header and framed credential.
4. A part count followed by one frame per encrypted part, in header order.

The [reader](../../SafeVote/Format2/SubmissionWire.lean) requires exact EOF and uses the admission reader's ballot bounds. The prefix and candidate each have a 16 MiB wire limit. [Audit.fits](../../SafeVote/Format2/AuditReference.lean) also limits the projected audit payload to 4 MiB, 256 rows, 256 ballot bodies, 64 registrations and 4,096 parts across ballots. Passing these checks does not reserve space for later close or tally evidence.

[Lean proves](../../SafeVote/Format2/SubmissionExact.lean) that appending any nonempty suffix to a valid SVB1 produces `invalid-wire` within the limit or `limits.exceeded` above it. Updating the enclosing frame length still cannot make the extended ballot pass `check-recording`.

## When a valid ballot exceeds the remaining history capacity

The developer preview refuses the new admission and preserves the witnessed history. The 3,814,556-byte bound covers one successfully completed, signed binary named ballot. Earlier rows, credentials and ballot parts already occupy part of the election’s audit budget. The preview reserves no quota per voter, so a ballot that fits on its own can exceed the remaining space. [Signed submission bound](../../SafeVote/Format2/DraftFits.lean) · [Projected limits](../../SafeVote/Format2/Submission.lean)

For a fresh submission, Lean returns `limits.exceeded` before the recorder reserves a position or asks for a checkpoint signature. The hosted cast endpoint returns HTTP 422 with `{"error":"cast-rejected"}`. The browser and terminal keep the exact signed submission for a recording check or an explicit retry. Neither issues a receipt on refusal. Retrying against the same full history gives the same result. A voter who still lacks a receipt should keep the saved packet private and contact the organizer. This decision covers the developer preview only. [Signed capacity regression](../../tests/admission-capacity.ts) · [Browser session](../../tests/test_hosted_voter_session.ts) · [Terminal session](../../tests/test_holder_session.ts)

## Result

[Lean](../../SafeVote/Format2/Submission.lean) authenticates the history and uses the same account transition as the public audit. The response names `check` as `candidate`, the prior checkpoint `root`, the proposed zero-based `position`, the ballot `revision` and its `tracker`. A refusal returns `refuse CODE` and exits with status 1.

**This is not a receipt.** The check establishes validity relative to the supplied history. It does not establish freshness, authorize a write, enforce the election clock, collect witness signatures or count a vote. An intake service must compare the expected head during the write, handle duplicate delivery and obtain verifiable evidence of recording. See [recording and retry](../hosting.md#the-receipt-contract) and [remaining work](../open-work.md#one-record-format).

## One witnessed append

`propose-recording test PIN CODE` accepts the same input as `check-submission`. The extra `checkpoint` field contains the exact base64-encoded checkpoint text to sign. Lean computes it from the original origin and all previous entries followed by the signed ballot entry. This test profile accepts no checkpoint extensions.

`check-recording test PIN CODE` takes a framed SVA1 history, a framed SVB1 return, then the raw signed note through EOF (at most 1 MiB). Lean reconstructs the entire next SVA1, checks its witness quorum and root, and compares the signed text with the proposal. It preserves prior attachments. The two pins must be obtained independently as before.

Lean verifies the original history once and validates the proposed ballot against it. It extends that account table and receipt list with the checked ballot, including after a credential replacement, an earlier vote or a definition amendment. Lean checks the extended packet’s size limits and authenticates its timeline, including the new checkpoint and witness signatures. A failed check returns its original refusal immediately. The credential reissue command shares this replay procedure. Both commands may reuse the verified definition, ceremony, lock signatures and amendment scan for an exact one-row extension. This requires identical pins, locked bytes, ceremony bodies, roll head, lock body and amendment bodies. Both the decoded rows and the raw log must extend the original prefix by the same row. [DefinitionTimeline.verifyAppend_eq](../../SafeVote/Format2/DefinitionTimeline.lean) proves equality with full timeline verification, including failures. No state carries over to the next call.

[Recording.record_eq_full](../../SafeVote/Format2/Recording.lean) proves that the optimized call returns the same result as full replay, including refusal codes. The signer checks its own proposal independently.

On success the JSON includes `check` set to `recorded`, the position, revision and tracker, the new root and the new SVA1 bytes as base64 `history`. [Witnessed.exactBytes and Recorded.appended](../../SafeVote/Format2/Recording.lean) relate those bytes to the submitted candidate and the new checkpoint. The [tests](../../tests/test_recording.ts) exercise two different positions and compare the entire packet against an independent encoding. This evidence establishes recording in that witnessed view. It cannot establish freshness, durable storage or final counting.

### One open ballot

The opt-in commands `propose-open-recording test PIN CODE` and `check-open-recording test PIN CODE` use the corresponding proposal and confirmation frames above. They accept an unamended open election with manual timing and automatic acceptance. The proposal returns the prior root and the checkpoint text for the next root. Confirmation requires a witness note over that text. It returns the new root, the extended SVA1 and a `windowHead` with a null voting window.

Run `make run-open-election` for the local walkthrough. Approve the roster and election in the organizer dashboard, then review and sign a ballot in the terminal. Lean authenticates the new witnessed history under the original pins. After the close, review the count on the organizer dashboard and download the signed SVU1. The walkthrough saves `receipt.json`, `recorded.sva` and `final.svu` under `build/reviews/<id>/`. This path uses a local test voter and public test decryption shares. [Walkthrough](../../scripts/dev/open-election.ts) · [Voter](../../tests/OpenDraft.lean) · [Recording verifier](../../SafeVote/Format2/OpenRecording.lean)

#### Recover a witnessed open ballot

The [open store](../../SafeVote/Format2/OpenStore.lean) accepts manual, automatically accepted test elections. Each command takes `test PIN CODE` and authenticates the witnessed histories under both pins.

| Command | Input and result |
| --- | --- |
| `verify-open-store-head` | Read an SVA1. Return its witnessed size and root after checking the intake policy. |
| `locate-open-recording` | Read a framed SVA1 then a submission. Return the matching position and tracker or `missing`. Before releasing a receipt, the recorder validates the complete submission at the original predecessor and checks the first signed receipt. |
| `verify-open-admission-prefix` | Read a framed earlier SVA1 then the later SVA1. Require the exact earlier entries at the start of the later log. Return both signed heads and both replacement counts. |

The [SQLite and PostgreSQL tests](wire-service-matrix.md#restart-the-open-election-recorder) resume a reserved ballot before freezing and reopening the history. The voter endpoint exposes head and cast. Only the supervisor can resume pending work directly.

#### Produce a signed mix unit

After the voting and canvass closes, the signed guardian sums provide an independent total for each contest. The producer accepts one mix unit in an unamended, manually closed, automatically accepted hybrid test election. It supports one binary plurality measure with Yes and No columns, at most one mark and no write-in text. Each shuffle accepts one to three ballots. With zero turnout, the open count uses an empty unit list. The producer requires both enrolled guardians and the public rehearsal decryption keys. [Profile check](../../SafeVote/Format2/OpenAdmission.lean) · [Shuffle limits](../../SafeVote/Format2/TestShuffle.lean) · [Opening factors](../../SafeVote/Format2/TestOpenFactors.lean) · [Zero-turnout test](../../tests/test_open_setup.ts)

`rehearse-open-unit test PIN CODE` reads a raw 32-byte seed, one framed SVU1 prefix of at most 16 MiB, then zero to five framed 3,405-byte signatures through EOF. Each frame starts with its four-byte unsigned big-endian length. The prefix holds the closed SVT1 and all signed sums, with zero mix units, zero open-count rows and an empty checkpoint note. The local host draws a fresh seed for each unit and keeps the same seed and prefix for all six calls. The public election record contains the resulting attachments. [Wire command](../../SafeVote/Format2/TestOpenUnit.lean) · [Host adapter](../../remote/format2/open-unit.ts)

First create the test authority ports with `createTestAuthorities({ allowOpenTally: true })`. With each successive reply, pass the returned `statement` bytes to the port below, append its signature to the request and call again. The JSON reply contains `role`, numeric `signer` and base64 `statement`. The command verifies the preceding signature before requesting the next one. [Authority permissions](../../remote/format2/authorities.ts) · [Signing role checks](../../SafeVote/Format2/SigningRow.lean)

| Request order | Role | Signer | Enrolled row key |
| --- | --- | ---: | --- |
| 1 | `mix-row` | 1 | East guardian |
| 2 | `mix-row` | 2 | West guardian |
| 3 | `open-row` | 1 | East guardian |
| 4 | `open-row` | 2 | West guardian |
| 5 | `ballots-row` | 0 | Canvass authority |

With all five signatures, the reply contains a single base64 `unit`. Lean replays both shuffle stages, the openings and the ballot report against the signed sums. The host then submits the SVU1 prefix containing this unit to `prepare-open-count test PIN CODE`, obtains the count signature and witnesses the final checkpoint. [Unit validation](../../SafeVote/Format2/TestOpenUnitWire.lean) · [Count finalization](../../remote/format2/open-operator.ts)

At `eb0a7a0f`, the fresh-election test recorded one Yes at checkpoint 8. It replayed the signed SVU1 as one counted ballot with totals `[1, 0]`, then reopened the original revision-one receipt and verified it as counted at checkpoint 17. With either pin substituted, no signer received a request. With the authority option disabled or the first mix signed by the wrong enrolled guardian, processing stopped at the first port. Changing a ciphertext chunk stopped finalization before the count or checkpoint was signed. Run `make open-election-cli`, then `node tests/test_open_cast.ts`. [Fresh ballot](../../tests/test_open_cast.ts) · [Signatures, count and receipt assertions](../../tests/open-cast-count.ts)

### One recording attempt

`recording-stream test PIN CODE` keeps a checked history in a single Lean process while the signer independently validates the proposed checkpoint. The caller sends three nonempty fields, each prefixed with its four-byte unsigned big-endian length.

1. Send the SVA1 history and SVB1 ballot, each at most 16 MiB. Read the flushed proposal JSON line. Its checkpoint is a request for a signature. The caller still has to reserve the position.
2. Send the signed note, at most 1 MiB, then close stdin. Only exact EOF permits the final JSON line. Accept the recording after stdout closes and the process exits successfully.

A refusal ends the attempt with `refuse CODE` and exit status 1. Discard the process on interruption. No second history, ballot or note can be submitted in the same process.

[RecordingSession.prepare_eq and finish_eq](../../SafeVote/Format2/RecordingSession.lean) prove equality of the Lean results with the ordinary proposal and recording calls. After a successful proposal, the confirmation equation covers any note, including a refusal. The [transport tests](../../tests/test_recording_stream.ts) separately compare actual bytes and exercise framing, truncation and trailing input.

The [host](../../remote/format2/recording.ts) starts this process only for a fresh ballot under [custody](../../remote/format2/coordinator.ts). Each verifier exchange has a two-minute deadline. The host checks that the stream is live before issuing the reservation and again before dispatch to the signer. A lost process after reservation can leave a pending vote. The same signed ballot can resume from the journal. Pending retries, committed receipts, credential changes and ordinary stores use the standalone commands.

The [host tests](../../tests/test_recording_attempt.ts) cover timeouts, refusal, extra output and interrupted callbacks. The [poll tests](../../tests/test_poll_recording.ts) check the separate signer invocation. The service stores a result only after successful verification and a final comparison with the reserved position and prior history.

### Independent proposal preparation

`proposal-stream test PIN CODE` lets the signer's own Lean process
start checking the history before a ballot is reserved. On a fresh guarded ballot the signer and recorder
run concurrently. Each attempt gets its own pair of processes. The recorder waits for the signer’s readiness and its own
proposal before entering the reservation transaction. It checks both
processes again before reservation and signing dispatch.

Both fields use a four-byte unsigned big-endian length and
contain between one byte and 16 MiB each.

1. Send the SVA1 history. A flushed `ready` line permits the next frame.
   Lean retains the history check privately, including any refusal.
   The time taken can reflect the work involved in checking that history.
2. Once the reservation is durable, check the live authority and compare
   the signer’s independently retained history and pins with the inputs
   used at startup. Send the reserved SVB1 ballot and close stdin.
3. Read the ordinary proposal result or refusal. Require EOF and the matching
   exit status. Compare the position, root and checkpoint before granting
   either signing operation. Discard the process on any interruption.

[`ProposalSession.finish_eq`](../../SafeVote/Format2/ProposalSession.lean)
proves the same result as `propose-recording` for every pair of permitted
field sizes. A malformed ballot still takes precedence over a history
error. Readiness conveys no verdict. The [transport tests](../../tests/test_prepared_proposal.ts)
cover changed pins or history, fencing during preparation, idle children,
concurrent submissions, invalid output and cleanup.

## Check an interrupted submission

After a lost reply, retrieve a [witnessed admission history](admission-wire.md) with the public definition pin and election code alone. Compare it locally with the head, tracker and exact signed candidate saved before sending. Keep these three saved values on the device. The [native check](../../SafeVote/Format2/Pending.lean) reads one request from stdin and accepts test elections only.

```sh
.lake/build/bin/safevote check-pending test PIN CODE < pending.bin
```

Use the same independently obtained pins as for `check-submission`. The request fields appear in this order.

| Offset | Field | Encoding |
| ---: | --- | --- |
| 0 | Saved history size and optional receipt query | Four bytes, as specified below |
| 4 | Saved history root | 32 raw bytes |
| 36 | Saved ballot tracker | 32 raw bytes |
| 68 | Signed candidate | Four-byte big-endian length followed by the exact SVB1 bytes |
| 72 + candidate length | Current witnessed history | SVA1 through EOF |

For an ordinary inspection, encode the saved size as a big-endian u32 from 1 through 256. To request a receipt decision, set byte 0 to ASCII `C` for the response to the cast or `H` for a separately retrieved service history. Set byte 1 to the expected revision minus one (revisions 1 through 256). Bytes 2 and 3 hold the saved size as a big-endian u16 with the same bounds. The two-history comparison accepts only an ordinary position.

A successful receipt query adds the boolean `confirmed` to the inspection report. Lean returns true when the saved entry and ballot body match at the saved position and the authenticated revision matches the request. For a cast response the checkpoint must end at that append. A service history can contain later entries. The caller may issue the receipt when it receives `confirmed: true`. A refusal carries no report.

Each packet has a separate 16 MiB limit. The complete request is at most 33,554,504 bytes. Lean verifies the current history and checks that its first `position` entries hash to the saved root. It authenticates the candidate and tracker under the credential and definition in force at that boundary, even when another entry took the slot.

Even for an exact match, the saved prefix plus the candidate must fit the [audit limits](../../SafeVote/Format2/AuditReference.lean), including 4 MiB of projected data with the current checkpoint note and 256 rows. The [largest saved position that can succeed](../../SafeVote/Format2/PendingLimits.lean) is **255**. The reader accepts 256, but adding the candidate would require 257 rows. A 256-entry history can still verify an earlier position.

For an exact match under the current definition, Lean can use the account transition it already checked in the full history. The signed entry and the complete ballot body must match at the saved position, and the ordered definition amendment IDs through that position must equal the final list. Later credential changes are allowed. All other cases replay the earlier history and check the candidate separately. The [authorization proof](../../SafeVote/Format2/Pending.lean) requires the same evidence on both paths.

An ordinary inspection returns one JSON line with six fields. The witnessed history supplies `size` and `root` (lowercase hex). The zero-based `position` equals the saved size, even if the ballot appears later. The signed candidate supplies `revision`.

**What occupies the saved position?** The `status` field describes only that position.

| Status | Meaning in this witnessed history | Possible `resolution` |
| --- | --- | --- |
| `pending` | The history ends immediately before the saved position. | `unresolved` |
| `exact` | The saved entry and its ballot body match at that position. Later entries are allowed. | `seen` |
| `occupied` | A different entry or attachment occupies that position. | Any of the four below |

**What does the whole history establish?** The `resolution` field gives the first matching result in this order.

| Resolution | Check and consequence |
| --- | --- |
| `seen` | An admission receipt carries the saved tracker. The ballot may have appeared later or been signed again over the same statement. Only `exact` establishes an exact match at the saved position. |
| `displaced` | The tracker is absent and another ballot used the same voter handle and revision. No valid extension of these log entries can admit the saved entry, even after a credential change. |
| `changed` | Neither match exists and this handle’s current credential ID differs from the saved ballot’s. The saved ballot is ineligible at this checkpoint. A later reissue can restore the original credential. |
| `unresolved` | None of the checks above matched. For example, another voter took the position and the saved voter’s revision remains unused. This result gives no permission to submit. |

A shorter history, a fork before the saved position or a boundary before the lock gives `refuse log.consistency`. A different saved tracker gives `refuse row.id`. Malformed framing gives `refuse invalid-wire` and exceeding a wire limit gives `refuse limits.exceeded`. An invalid witness or candidate propagates its verification error. A refusal yields no finding. Keep the saved packet if the check fails or the position does not match exactly.

All findings concern the supplied history. Even `exact` with `seen` can describe a recorded ballot that a later reissue voided. Freshness and final counting require separate evidence. The [24 shared cases](../../tests/pending-fixture.ts) cover 26 reports and nine refusals. They include all four resolutions for `occupied`, a later history presented as an immediate cast reply, and a valid ballot presented with the wrong expected revision. The [native tests](../../tests/test_pending.ts) also check amended histories and wire limits.

## Compare two histories after an interrupted submission

The [recovery decision table](interrupted-recovery.md) explains when to preserve both records, what can support a receipt and which questions need independent evidence.

If you obtain a second witnessed history, check both copies locally against the same saved ballot. Keep any verified finding from the first check, the private saved packet and both original histories. Record where each history came from separately. This command accepts test elections only.

```sh
.lake/build/bin/safevote check-pending-pair test PIN CODE < pending-pair.bin
```

Use the same independently obtained definition pin and election code as for [the single-history check](#check-an-interrupted-submission). Start with its 68-byte header. A frame is a four-byte unsigned big-endian length followed by that many bytes.

```text
u32be(position) || root[32] || tracker[32] || frame(SVB1) || frame(first SVA1) || second SVA1
```

The position is the saved history size. Supply the second SVA1 through EOF without a length word. Each of the three packets must be nonempty and at most 16 MiB. The request limit is **50,331,724 bytes** (76 bytes plus three packet allowances), excluding the pins.

[Lean](../../SafeVote/Format2/Pending.lean) verifies both histories under the same pins and checks the saved head, tracker and signed candidate against each. A successful JSON reply contains four fields. `first` and `second` are the complete six-field reports from the single-history check in input order. Lean compares the original log entry bytes in order to derive `relation` and `firstDifference`.

| `relation` | Comparison of verified entries | `firstDifference` |
| --- | --- | --- |
| `same` | Identical entries and length. The witness signatures may differ. | `null` |
| `first-shorter` | The first list is a strict prefix of the second. | `null` |
| `second-shorter` | The second list is a strict prefix of the first. | `null` |
| `fork` | At least one position covered by both lists has different entry bytes. | Earliest such zero-based position |

A difference in the overlap takes precedence over length or matching trackers. The [signed examples](../../tests/pending-fixture.ts) include a new ballot signature with the same tracker at position 7. That changes the entry and yields `fork` at 7. Another pair agrees on the exact saved ballot at 7 and forks at 8. Both findings can therefore be `exact` even when the histories conflict.

Preserve both copies for review. The comparison cannot establish that the sources were independent, identify the latest history, authorize a new ballot or determine the final count.

The reply limit is 640 UTF-8 bytes excluding the CLI newline. If either check fails, the command returns a single `refuse <code>` with no partial report or relation. On refusal or interruption, retain any earlier finding you verified separately.

## One witnessed credential reissue

`propose-reissue test PIN CODE` takes three frames, the current SVA1, the signed roll amendment body and the new credential. Each starts with a four-byte big-endian length. The history limit is 16 MiB and the two other limits are 1 MiB each. `check-reissue test PIN CODE` additionally requires a raw signed note through EOF (at most 1 MiB).

[Lean](../../SafeVote/Format2/Reissue.lean) constructs the entry and checks the official signatures, current credential, new credential and account policy. The proposal returns `check` set to `reissue-candidate`, the prior root, the zero-based position, the handle, old and new credential digests, the effect and the base64 checkpoint. Confirmation returns `reissued`, the new root and base64 history in place of the checkpoint. Both paths use the original definition and election pins.

`Candidate.transition` proves that the rotation preserves the number of ballots already submitted and leaves other accounts unchanged. `preserved` proves that decoding the witnessed result recovers the original ballot bodies and roll, plus the appended change. Under the reissue policy, only `void-earlier` frees an occupied slot. A replacement vote advances the revision even when the earlier vote is void. The earlier receipt remains evidence of recording.

[Reissue.confirm_eq_full](../../SafeVote/Format2/Reissue.lean) proves that confirmation returns exactly the full verifier result. The verifier checks the earlier history, both officials’ signatures and the proposed account change. It then checks the signed extension and applies that one change to the verified table. [The projection proof](../../SafeVote/Format2/TimelineAppend.lean) binds the new entry, amendment body and credential to the exact next position. [The scan proof](../../SafeVote/Format2/AmendedScan.lean) keeps every earlier receipt in order.

### Replace a voting credential with a test passkey

Use the independently obtained definition pin and election code with both commands. Each input below is a separate frame with a four-byte unsigned big-endian length. The final frame ends at EOF.

| Native command | Input frames in order |
| --- | --- |
| `challenge-platform-replacement test PIN CODE` | Witnessed SVA1 (up to 16 MiB), voter handle (32 bytes), fresh registrar nonce (32 bytes), new uncompressed P-256 public point (65 bytes) |
| `attach-platform-replacement test PIN CODE` | Same SVA1, voter handle (32 bytes), canonical new credential (up to 256 bytes), reserved signing statement (up to 1,024 bytes), issuer row signature (3,405 bytes), reviewer row signature (3,405 bytes) |

The challenge command authenticates the account and checkpoint, checks the signed policy for `vote.example.test` and requires the current definition to allow `webauthn-es256`. Its JSON reply uses a number for `size` and lowercase hex for `root`, `handle`, `oldId`, `newId`, `nonce`, `approved` (policy digest), `policy` (policy bytes), `credential`, `challenge` and `statement`. The registrar compares the account and checkpoint to its approved target. The authenticator signs the decoded 32-byte challenge, which binds the election, policy, checkpoint, handle, both credential IDs and nonce. The browser keeps its WebAuthn credential selector (`rawId`) locally. [Challenge reader and proof](../../SafeVote/Format2/PlatformChallenge.lean)

Submit the resulting possession assertion to `prepare-platform-replacement` and reserve the approved statement. The issuer and reviewer sign the same decoded statement bytes. The attachment command verifies both signatures, the account transition and the exact reserved bytes. Its single JSON field `body` contains the base64 canonical `keep-earlier`, `device-change` amendment. Recording takes the decoded body and new credential through the witnessed reissue flow above. The registrar's private journal controls consent, nonce use and freshness. [Possession check and reservation](webauthn-enrollment-preview.md#reserve-an-unsigned-replacement) · [Attachment reader and proof](../../SafeVote/Format2/PlatformAttachment.lean)

Run `node tests/test_platform_commands.ts` to compare the challenge with a captured authenticator assertion and reproduce the original dual-signed amendment byte for byte. The test also changes the nonce and key, swaps the signers, substitutes the reserved statement, and checks refusal codes for incorrect pins, policy and framing. [Signed command fixtures](../../tests/test_platform_commands.ts)

### Match a signed amendment to its reservation

After the issuer and reviewer sign, the registrar runs `safevote check-reserved-reissue test PIN CODE` with the same witnessed history used for the reservation. Send four frames on standard input. Each starts with a four-byte unsigned big-endian length. The fourth frame ends at EOF.

| Frame | Contents | Maximum |
| --- | --- | --- |
| 1 | Reserved signing input, including the `sv2/id` domain and its zero byte. Decode the registrar’s hex `statement` field to raw bytes. | 1,024 bytes |
| 2 | Witnessed SVA1 immediately preceding the proposed amendment | 16 MiB |
| 3 | Canonical roll amendment body carrying the issuer and reviewer signatures | 1 MiB |
| 4 | New credential bytes whose SHA-256 digest appears in the amendment | 1 MiB |

Lean verifies the history under both pins and checks the signatures, the credential and the account transition. It returns `{"check":"matched"}` and a newline when both officials signed the exact reserved bytes. The registrar can then submit those same amendment and credential bytes for witnessed recording. The reservation itself stays in the registrar’s journal. [Matching proof](../../SafeVote/Format2/Reissue.lean) · [Reservation procedure](webauthn-enrollment-preview.md#reserve-an-unsigned-replacement)

The Chromium fixture exercises five refusals. Changing a byte in the reservation returns `row.mismatch`. Damaging a signature returns `amend.signature`. Using the history after this replacement has already been applied returns `amend.credential`. A trailing byte returns `invalid-wire`, and live mode returns `invalid-arguments`. Replay the fixture with `node tests/test_witnessed_platform.ts --final`. [Signed fixture tests](../../tests/test_witnessed_platform.ts)

### Reuse a confirmation report

Both `check-recording` and `check-reissue` include `windowHead` in the local JSON reply. [Witnessed.readHead_eq](../../SafeVote/Format2/Recording.lean) proves that a fresh `verify-window` with the same pins on the returned history computes the same result. A supported history yields the size, root and window described below. A manual poll has `window: null`. An unsupported schedule yields `windowHead: null` and the hosted coordinator refuses it.

The [coordinator](../../remote/format2/coordinator.ts) checks the new size and root before committing. Only the winning commit can populate its private copy. Each use reads the database again and compares the complete history and head. A different history needs fresh verification, even when its stored size and root match. Time checks still run for each reservation. The signer and the archive verify their inputs independently.

A fresh ballot also needs a durable copy of the new history. Lean
[proves](../../SafeVote/Format2/RecordingPrefix.lean) that comparing
the exact prior packet and the exact recorded packet with the same pins
will recover the same two heads. The in-process [retention path](../../remote/format2/retained-store.ts)
can use that result once. It takes the winning receipt, reads the committed
bytes again and matches the authenticated tip and the proposed successor
byte for byte. The retention store still checks its version, freeze state,
storage budget and transaction. The signer still constructs a separate
proposal before signing.

This association stays in memory. A copy sent to a different process,
a different witness note with the same root, a new tip, an interrupted
write or a restart requires ordinary verification for a new append. A
credential change uses the ordinary prefix check. Reopening a stored
history still verifies it independently.

## Verify the admission window

Use the [native window reader](../../SafeVote/Format2/ClockCommand.lean) to obtain the schedule. Run the clock decision only for scheduled polls. Each success prints one LF-terminated JSON object and exits with status 0. A refusal prints `refuse REASON` and LF and exits with status 1. Both require the literal mode `test`. Wrong arguments or malformed pins give `invalid-arguments`.

```sh
.lake/build/bin/safevote verify-window test PIN CODE < admissions.sva
.lake/build/bin/safevote clock-decision test < observation.bin
```

For `verify-window`, supply the independently trusted definition pin and election code as 64 lowercase hexadecimal digits each. Stdin is one complete [SVA1 history](admission-wire.md) through EOF, at most 16 MiB, without an outer length word. The command verifies the history under both pins before reading the schedule. It propagates admission errors, including `invalid-wire` for malformed framing and `limits.exceeded` for oversize input.

Success returns the authenticated checkpoint `root` (64 lowercase hex digits), its entry count `size` and the field `window` from the same history. This verifies the supplied checkpoint without proving it is the latest one.

- A locked interval of `[10,20)` sets `window` to `null` if every subsequent definition still uses that interval. Any intermediate switch fails with `class.unsupported`.
- For any other locked interval the [window reader](../../SafeVote/Format2/VerifiedWindow.lean) requires **no definition amendments**, even if an amendment leaves both times unchanged. It returns `class.unsupported` for such a history. A credential reissue is a roll change and is allowed. A closing time over `9007199254740991` gives `limits.exceeded`.
- For a scheduled poll, `window` is an object such as `{"closes":200,"opens":100}`. Use these authenticated times for clock decisions. The command does not return or enforce retention deadlines.

Voters and observers can also [review a signed closing-time extension](schedule-amendments.md) on a witnessed history. This check reports the hours by log position. The guarded recorder can install the witnessed extension, activate it under separate authority and check the revised cutoff during intake, freeze and finalization. The ordinary window reader continues to enforce its original input profile.

### Check a clock observation

For `clock-decision`, stdin is exactly 33 **unframed** bytes. Byte 0 selects the action. At offsets 1, 9, 17 and 25 supply `opens`, `closes`, the previously persisted maximum observation `high` and the current observation `now`. Each is an unsigned 64-bit big-endian Unix second in `0..9007199254740991`. Short input, an unknown tag, an out-of-range second or `opens ≥ closes` gives `invalid-wire`. Longer input gives `limits.exceeded`.

| Tag | Action | When `allowed` is true |
| --- | --- | --- |
| `00` | Check a new reservation | `opens ≤ now < closes` and `high ≤ now` |
| `01` | First freeze, no pending reservation | `now ≥ closes` |
| `02` | First freeze, reservation pending | Never |

The reply contains `high = max(high, now)` and a Boolean `allowed`. For example, a reservation at the closing second 200 with prior maximum 199 returns `{"allowed":false,"high":200}`. **A negative decision is a successful observation.** Persist the returned maximum even when refusing the operation. A later rollback into the voting interval cannot reopen reservations. Freeze still needs a current reading at or after close.

The [decision](../../SafeVote/Format2/AdmissionWindow.lean) takes no pins, history or database state. The caller must use the verified window, check the head, vacancy and frozen state under lock and persist the observation atomically. The command neither samples the clock nor authenticates the time source.

### Which clock decides whether a ballot is on time?

In the scheduled developer preview, the deciding time is the recorder’s whole Unix second under the election lock when it reserves the exact submission. SQLite reads the service host’s clock. PostgreSQL reads the database host’s `clock_timestamp()` after taking the lock. The coordinator checks at dispatch and again after verifying the ballot or credential reissue. Only a committed reservation can be completed later. Sending a ballot, reaching the HTTP service or starting a database transaction before close does not reserve a place. Stale heads and competing requests still record the observation. Once a ballot is committed, an exact retry or a valid second signature on the same statement can recover the first receipt without a new reservation. Manual rehearsals skip the time check. [SQLite clock](../../remote/format2/store.ts) · [PostgreSQL clock](../../deploy/postgres/002_format2.sql) · [PostgreSQL verifier adapter](../../deploy/postgres/format2.ts)

**Clock tolerance.** The preview grants zero seconds of grace at either end of the signed interval. A backward step below the highest previously observed second also blocks new work until the clock catches up. The maximum starts at zero. There is no independently verified bound on the host’s offset from UTC. A fast clock can close voting early in actual UTC, and a slow clock can leave it open late. In a supervised poll, every primary transaction compares the maximum with a separate clock row in the prefix file under the election lock. Each advance commits to the prefix file first. A missing clock or a mismatch stops the transaction for operator review. Restoring both to the same older state can go undetected.

These examples use the signed interval **[100, 200)**.

| What happened | What the voter or observer can establish |
| --- | --- |
| A ballot passes the locked check at 199 and its reservation commits. The witness is unavailable. After restart, intake and witness sign the checkpoint at 201. | The voter can run `check-pending` to verify that the witnessed history contains the exact saved ballot at the reserved position. An observer with the history and independent pins can verify the signed schedule and checkpoint. The two signatures authenticate the signers’ claimed time of 201. The public evidence does not establish the recorder’s earlier reading of 199. |
| Another voter’s valid ballot first reaches intake at 201, with no existing reservation for it. | Intake refuses `outside-window` and the head stays unchanged. The same cutoff applies at exactly 200, including to a request queued before 200 whose reservation lock becomes available at 200. The refusal supplies no signed arrival time and makes no claim about copies sent elsewhere. |

The voter’s local clock is unnecessary for either verification. The preview returns a witnessed history on successful recording and does not issue the separate pre-entry signed `received` promise described in [§7.5](07-log.md#75-receipts). Timeliness of the reservation therefore rests on the recorder enforcing its clock rule. The [SQLite and PostgreSQL ballot examples](../../tests/recording-window.ts) use real signatures with controlled clocks. The [queued PostgreSQL example](../../deploy/postgres/test-window.ts) holds the actual election lock across closing.

## Local test storage

[openRecordingStore](../../remote/format2/store.ts) creates a database exclusively when given an initial verified SVA1. Reopening requires the same definition pin and election code. The host snapshots the submitted bytes before doing asynchronous work.

1. Look for an exact recorded return. Recheck its original signed extension and return the same witnessed bytes on retry, even after the current head changes.
2. Otherwise check the expected size and root and ask Lean for a proposal. In a write transaction, recheck the head and reserve that one candidate. Ballots and reissues compete for the same position. An exact reissue retry must match both the signed body and the replacement credential. A different pending candidate blocks a competing writer.
3. On `resume`, recheck the reserved ballot or reissue against the prior history. If a guarded retry has a saved note, use it. Otherwise give the proposed text to the signing callback outside the transaction. A refusal or missing witness leaves the reservation in place.
4. Lean checks the signed extension. One primary transaction stores the new SVA1 and the note for that slot. In ordinary mode the first primary commit selects the result.

The [recording coordinator](../../remote/format2/coordinator.ts) uses this
protocol with SQLite or [PostgreSQL](../../deploy/postgres/format2.ts). The
[recording model](../../specs/README.md#format-2-recording) assumes a single
durable primary without rollback or cloning.

### Recover a receipt after signing the same statement again

A [ballot tracker](07-log.md#75-receipts) identifies the signed statement.
Signing that statement twice may produce two different submissions. When
the ordinary append path refuses a retry because of the head, reservation,
window or ballot state, the recorder can look for a committed receipt.

1. [Lean](../../SafeVote/Format2/Command.lean) reads the same framed SVA1
   and SVB1 as `check-submission` with `locate-recording test PIN CODE`.
   It authenticates the latest history and binds the candidate header to
   the election and log entry. The reply carries `check: located` with
   position and tracker for one matching revision, or `check: missing` for
   an absent match or malformed candidate. History verification errors
   remain errors.
2. The [coordinator](../../remote/format2/coordinator.ts) asks Lean to
   validate the full resubmission at the original predecessor. That check
   includes the signature, credential and encrypted parts. A tracker on
   its own cannot release a receipt.
3. The recorder replays the original stored submission and witnessed note,
   checks continuity with the current history and returns the original
   evidence. It leaves the log, reservation and current head unchanged.

An uncommitted reservation still requires the exact saved bytes. A recorder
provisioned with an existing prefix can recover receipts for its own
committed slots. Earlier imported entries lack the original stored replies.
[Shared store tests](../../tests/recording-resigned.ts) · [Quint replay](../../specs/mbt/recording-resigned.ts)

### Guarded recording

In [guarded mode](../recovery.md#guarded-intake-rehearsal), the reservation
journal selects the first verified note **before** the primary commit.
It binds the exact note and next head to SHA-256 of each complete SVA1
packet, before and after the append. The active writer, pins, prior head,
position, payload and credential must still match. Saving the note leaves
the reservation serial unchanged, so a serial comparison alone is insufficient.
An exact retry after transaction rollback verifies and reuses the saved
note. The [recorder model](../../specs/append-winner.qnt) allows concurrent
witness calls before selection. A delayed reply cannot replace a saved note.

The [supervised poll](../recovery.md#resume-an-admission-signature) also
checks each signature before assembling the note. Its reservation journal
tracks the signer’s identity, revision and state digest at the same
reservation serial. The checkpoint survives note selection and clears
only on acknowledgment. Ordinary recorder callbacks and the opening
checkpoint do not use this per-position signer.

Both supervised polls also keep a [separate local copy](../../remote/format2/prefix.ts)
of the witnessed history. The [retention adapter](../../remote/format2/retained-store.ts)
checks continuity before signing and retains the committed history before
returning a result. If the primary commits but the reservation journal has
not acknowledged the entry, startup stops for [explicit recovery](../recovery.md#acknowledge-one-committed-recording).
If the journal acknowledged the entry but saving the full history failed,
retry the exact signed bytes before freeze intent. The [voter site](../../ui/format2-voter/README.md)
saves an encrypted pending return for this purpose. A retry for an older
position must agree with the later retained log. It never moves the saved
head backwards. See the [storage limits](../hosting.md) and
[history comparison](admission-wire.md#compare-two-admission-histories).

## Freeze before closing

Call `store.freeze(expected)` with the size and root the operator intends to close. Lean checks the current history. A write transaction then rechecks those bytes and refuses any pending reservation. If a new entry committed, refresh the head. If a witness is outstanding, finish that reservation before retrying. Do not discard it.

After a successful freeze, a new ballot or credential change fails with `recording-frozen`. The recorder can still return the first receipt for an exact retry or a valid second signature on the same statement. Freezing the same head again returns the same verified history, even after reopening SQLite. Send those bytes to the [close commands](tally-wire.md#from-witnessed-admissions-to-a-final-packet).

The [Quint model](../../specs/freeze.qnt) treats SQLite write transactions as atomic. The [store tests](../../tests/test_recording_store.ts) check a pending signature, a stale head, a competing signature after freeze, reopening and a valid new ballot after a zero-turnout freeze. A scheduled first freeze before closing gives `still-open`. A pending reservation blocks freeze even at the deadline. See the [admission-window model](../../specs/admission-window.qnt) for the separate time checks.

Before close signing the supervised poll also marks the retained head frozen,
binding its size, root and exact history digest. An interrupted write can be
completed from the verified frozen primary. Once the retained marker is
present, an open primary at the same head fails recovery. Restoring both
databases together can still conceal rollback. The
[finalization journal](tally-wire.md#resume-a-frozen-election) retains the
subsequent signatures. A [completed poll archive](../organizer.md#check-an-archived-result-after-database-loss)
requires the final signed record and an independently kept summary.

## Sign a test checkpoint

The [checkpoint coordinator](../../remote/format2/checkpoint-ports.ts) sends only
public bytes to [Lean](../../SafeVote/Format2/TestCheckpoint.lean). For the
supervised poll, first run `checkpoint-roster test PIN CODE` on one framed
SVA1 history. Lean verifies the history under both pins and requires exactly
one witness with threshold one. The base64 `roster` field contains four
frames in order, the log origin, intake public key, witness name and
witness public key. Compare all four with the independently supplied
[setup ports](../../remote/format2/setup.ts).

The following operations take `test` as their only argument after the name.

1. `prepare-checkpoint` takes a frame of canonical checkpoint text and a
   32-bit signer count. Intake comes first, followed by the witnesses. Each
   signer contributes three frames containing the name, public key and
   eight-byte big-endian timestamp. Lean validates the roster, log origin
   and extension-free text and returns the exact signing inputs as base64
   strings in `messages`.
2. Each intake or witness callback receives a copy of its own message.
   It returns a signature without exporting its private key. The local
   [test adapter](../../remote/format2/checkpoint.ts) uses ephemeral keys.
3. To check one reply, `verify-checkpoint-part` takes the prepared input
   followed by a four-byte, big-endian signer index and one framed 3,405-byte
   signature. Intake has index zero. A successful response is
   `{"verified":true}`. This checks only that participant’s signature over
   the exact checkpoint and its own name and time. Keep the full roster
   and times fixed when collecting the rest.
4. `finish-checkpoint` takes the prepared input followed by one framed signature
   per signer in the original order. Lean constructs the note and checks it
   against the intake and every requested witness. A successful response
   contains the base64 `note`. All operations reject trailing bytes.

For a supervised admission, the [signer](../../remote/format2/admission-signer.ts)
reconstructs the proposed text from the reserved request and the retained
predecessor. It saves one timestamp for the round. For intake and then
the witness, it records a grant before calling the key and saves the
signature only after `verify-checkpoint-part` succeeds. On restart it
rechecks each saved part. A grant without a verified reply blocks another
key call.

The caller must independently bind the proposed history and signer roster
to the election. The check cannot establish clock accuracy, independent
witness operation or persistent protection against rollback.
