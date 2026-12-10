# Calling the Lean core

Swift, Kotlin, Rust and Python use the same native entry point. The Node TypeScript client invokes the local executable. Validation and arithmetic run in Lean on both paths.

```sh
make native
```

This produces `build/libsafevote.dylib` on macOS or `build/libsafevote.so` on Linux. The host library links to the pinned toolchain's Lean shared runtime. Keep the library and its sibling runtime (`libleanshared.dylib` on macOS or `libleanshared.so` on Linux) together in a trusted folder. The library searches its own directory for the runtime. A distributable mobile build will need a runtime built for its target CPU, operating system and SDK. The host binary, code signatures and run paths are platform-specific.

## Browser and device policy

Use the [shared Lean core](shared-core.md) for both sealing and verification. Browser WebAssembly is the migration target. The native ABI exposes verification and a separate in-memory sealing operation. The platform supplies randomness. A host may use Wasm where measured packaging or isolation benefits justify it.

## Format 2 recording evidence

Supply the expected mode (test or live), an independently authenticated 32-byte definition digest and 32-byte election code, and at most 4 MiB of [binary evidence](../wasm/README.md#recorded-ballot-evidence). Keep the saved tracker separate.

To check a particular voter’s receipt, pass the **32 raw bytes** of the tracker saved when voting. Never obtain this value from the evidence or the verifier’s reply. The tracker stays in the calling client. Only the public evidence, mode and pins reach the verifier.

| Host | Check a saved tracker in test mode |
| --- | --- |
| Swift | `try SafeVote.verifyMyRecording(mode: .test, definitionPin: pin, electionCode: code, evidence: data, savedTracker: saved)` |
| Kotlin | `SafeVote.verifyMyRecording(SafeVote.Mode.TEST, pin, code, data, saved)` |
| Rust | `safevote::verify_my_recording(Mode::Test, &pin, &code, &data, &saved)` |
| Python | `api.verify_my_recording("test", pin, code, data, saved)` |
| Node | `verifyMyRecording(executable, "test", pin, code, data, saved)` |

All five return UTF-8 bytes without a trailing newline. Handle the three outcomes separately.

- `recorded <tracker> <root> <index>` means Lean verified the recording and the client matched its tracker. The zero-based index identifies an entry at that checkpoint. A later replacement can void an earlier recorded ballot. Freshness and counting require separate evidence.
- `refuse host.tracker-mismatch` means the recording verified but belongs to a different tracker.
- Other `refuse <code>` replies pass through unchanged from Lean. A malformed saved tracker is an argument error. Swift throws `SafeVoteError.invalidSavedTracker`, Kotlin throws `IllegalArgumentException`, Rust requires `&[u8; 32]`, Python raises `TypeError` or `ValueError`, and Node throws `RangeError`.

To verify public evidence alone, call `verifyRecorded` (Rust and Python use `verify_recorded`) with the same arguments except the last one. This lower-level call never checks a saved tracker. The [C API](../native/safevote.h) accepts mode 0 for test and 1 for live. Status zero means the caller owns a reply to free with `safevote_free_v1`. Node uses the CLI.

The 4 MiB allowance covers evidence alone. The C function returns status 1 for a bad mode or pin length and 2 for oversized evidence. Swift throws `SafeVoteError.transport(status)`, Rust returns `Err(status)` and Python raises `ValueError` for a nonzero status. Kotlin rejects bad lengths with `IllegalArgumentException` before entering Lean and raises `IllegalStateException` for a failed native call. Node throws `RangeError` for invalid arguments. A valid request can still produce a `refuse` reply from Lean.

Run `make clients` on a development host. These tests exercise Swift and the Kotlin JVM binding on the host. Mobile packaging and device tests remain open.

## Comparing two signed views

Run `.lake/build/bin/safevote verify-extension test PIN CODE` with the same
independently obtained hex pins as for `verify-recorded`. Use `live` only for
a live definition. Write the earlier evidence length as an unsigned four-byte
big-endian integer, the earlier binary evidence, then the later evidence
through EOF. Each packet must be nonempty and at most 4 MiB. Keep the earlier
packet independently so the source of the later view cannot choose both.

`consistent <earlier-root> <earlier-size> <later-root> <later-size>` includes
hex roots and decimal log sizes. Equal histories pass. A shorter history or
changed prefix returns `refuse log.consistency` after both verifications pass.
A valid extension can still contain a replacement that voids the original
ballot. See [the proof and limits](assurance.md#comparing-recorded-views).
Run `make verify-recorded` for signed examples.

All five clients accept two separate buffers and return the same UTF-8 reply without a trailing newline. Node supplies the framing to the CLI. On macOS, all public verification requests go through a temporary file descriptor to avoid a stalled synchronous socket transfer. The adapter exclusively creates a private empty file and unlinks it before writing. It closes the descriptor on both success and failure. This path is for public verification only. It never receives private ballot preparation data or the independently saved tracker.

| Host | Compare two views in test mode |
| --- | --- |
| Swift | `try SafeVote.verifyExtension(mode: .test, definitionPin: pin, electionCode: code, earlier: first, later: second)` |
| Kotlin | `SafeVote.verifyExtension(SafeVote.Mode.TEST, pin, code, first, second)` |
| Rust | `safevote::verify_extension(Mode::Test, &pin, &code, &first, &second)` |
| Python | `api.verify_extension("test", pin, code, first, second)` |
| Node | `verifyExtension(executable, "test", pin, code, first, second)` |

The C function `safevote_verify_extension_v1` takes the same mode and pins as `safevote_verify_recorded_v1`, followed by two buffer and length pairs and the usual output slots. An empty view is an argument error (status 1). The size limit applies separately to each view (status 2).

## Check changes to election rules

Use the original locked definition digest and election code, 32 bytes
each. The [rules packet and recording packet](spec/definition-wire.md)
are different inputs. Both have a 16 MiB limit. The arguments are the same
as for `verifyTally` below, substituting the corresponding packet.

| Client | Rules history | First recording under the current rules |
| --- | --- | --- |
| C | `safevote_verify_definition_v1` | `safevote_verify_amended_ballot_v1` |
| Python and Rust | `verify_definition` | `verify_amended_ballot` |
| Swift, Kotlin and Node | `verifyDefinition` | `verifyAmendedBallot` |
| [Browser worker](../wasm/README.md#check-changes-to-election-rules) | `await verifier.verifyDefinition(…)` | `await verifier.verifyAmendedBallot(…)` |

A rules reply contains the exact UTF-8 JSON report or `refuse <code>`.
Host recording replies use the same bytes as `verifyRecorded`. The browser
returns its usual recording object. Always compare the tracker with the
one saved at voting. The witness checkpoint ends at the selected header.
A subsequent amendment can still void a contest. This profile covers
only the original roll and the first revision for that handle.

## Audit every admission

Use the same pins and calling conventions as the [rules checks](#check-changes-to-election-rules)
with a full [SVA1 packet](spec/admission-wire.md). The C function is
`safevote_verify_admissions_v1`. Swift, Kotlin, Node and browser clients
expose `verifyAdmissions`. Python and Rust expose `verify_admissions`.
The 16 MiB input bound covers the whole packet. A successful response is
the original UTF-8 JSON report. Handle `refuse <code>` before parsing JSON.

The report includes one record per admission, even for a superseded
revision. Its parts column only reflects changes in the definition. Do
not sum these rows as votes. Run `make verify-admissions clients` for the
shared synthetic history and signed alternate records.

## Check the amended canvass

Use `verifyAmendedCanvass` in Swift, Kotlin, Node and the browser, or
`verify_amended_canvass` in Python and Rust. The C entry point is
`safevote_verify_amended_canvass_v1`. Pass the same mode and pins as for
admissions, followed by the [SVC1 evidence](spec/amended-canvass-wire.md).
Decode the owned UTF-8 bytes as JSON after checking for `refuse <code>`.
The selection is in registration order. Preserve both fingerprint warning
lists and distinguish an empty parts list from an absent ballot.

## Format 2 integer recount

Pass a bounded [SVT1 packet](spec/tally-wire.md) with independent 32-byte
definition and election pins. These APIs return the original UTF-8 bytes
without a newline. Check for `refuse <reason>` before decoding the
[JSON report](spec/tally-wire.md#result). A transport failure is separate
from a refusal. Show any unchecked fingerprint names alongside the result.

| Host | Recount a test election |
| --- | --- |
| Swift | `try SafeVote.verifyTally(mode: .test, definitionPin: pin, electionCode: code, evidence: packet)` |
| Kotlin | `SafeVote.verifyTally(SafeVote.Mode.TEST, pin, code, packet)` |
| Rust | `safevote::verify_tally(Mode::Test, &pin, &code, &packet)` |
| Python | `api.verify_tally("test", pin, code, packet)` |
| Node | `verifyTally(executable, "test", pin, code, packet)` |
| [Browser worker](../wasm/README.md#recount-a-signed-integer-election) | `await verifier.verifyTally("test", pin, code, packet)` |

`make clients` checks all five host adapters against the same Lean
executable with a valid result, an empty contest, an incorrect signed
total, truncation and the 16 MiB input boundary. These host tests run
on the developer machine. Mobile packaging and measurements remain open.

## Check final ballot status

For an SVT1 **test** record, use the same arguments as the recount above.
Call `verifyDisposition` in Swift, Kotlin, Node and the browser or
`verify_disposition` in Python and Rust. The C entry point is
`safevote_verify_disposition_v1`. Live mode is refused. The [report](spec/tally-wire.md#check-which-ballots-counted)
adds every ballot’s log position, revision, tracker and counted flag.
Compare the saved tracker and revision with a unique row. A missing tracker
means the record cannot confirm that ballot. A false counted flag alone
does not tell you why a recorded ballot was excluded.

The [offline example](../scripts/verify-example.ts) uses the Node binding.
`make clients` compares each binding’s response bytes with native Lean on
valid and empty results, a wrong signed total, truncation and boundary inputs.

## Recount after amendments

For [SVX1 evidence](spec/amended-tally-wire.md), use the same arguments
and response handling as above with `verifyAmendedTally` in Swift, Kotlin,
Node and both browser APIs, or `verify_amended_tally` in Rust and Python.
The C symbol is `safevote_verify_amended_tally_v1`. Authenticate the
original pins independently. Report selected ballots and contest turnout
separately. A later change can void one part of a selected ballot.

## Compare two completed elections

Use the same independently authenticated pins and two complete [SVT1
records](spec/tally-wire.md#compare-two-completed-records) from separate
sources. Each packet must be nonempty and at most 16 MiB. The C entry
point `safevote_verify_agreement_v1` takes two pointers and lengths.
The host clients return owned UTF-8 bytes without a newline.

| Host | Compare two records for the same election |
| --- | --- |
| Swift | `try SafeVote.verifyAgreement(mode: .test, definitionPin: pin, electionCode: code, left: a, right: b)` |
| Kotlin | `SafeVote.verifyAgreement(SafeVote.Mode.TEST, pin, code, a, b)` |
| Rust | `safevote::verify_agreement(Mode::Test, &pin, &code, &a, &b)` |
| Python | `api.verify_agreement("test", pin, code, a, b)` |
| Node | `verifyAgreement(executable, "test", pin, code, a, b)` |
| [Browser worker](../wasm/README.md#compare-two-completed-elections) | `await verifier.verifyAgreement("test", pin, code, a, b)` |

For two [SVX1 records](spec/amended-tally-wire.md#compare-two-completed-records),
use the same arguments with `verifyAmendedAgreement` in Swift, Kotlin,
Node or the browser, and `verify_amended_agreement` in Python or Rust.
The C entry point is `safevote_verify_amended_agreement_v1`. Choose the
expected format before reading either packet. Keep the original mode and
pins across all amendments.

`agreed <rootHex> <size>` identifies the common final checkpoint. A
`refuse <reason>` can indicate a failed replay or a conflict between
valid records. Preserve both copies for investigation. Use the single
recount for totals and unchecked fingerprint names. Agreement cannot
establish whether the records came from independent sources or are current.

## Read both sets of checkpoint times

To receive a [signed times report](spec/checkpoint-times.md), keep the
same arguments and append `Report` to either comparison method in Swift,
Kotlin, Node and the browser. Python and Rust expose
`verify_agreement_report` and `verify_amended_agreement_report`. The C
symbols are `safevote_verify_agreement_report_v1` and
`safevote_verify_amended_agreement_report_v1`. Check for a refusal first,
then decode the owned UTF-8 JSON. Preserve the side and checkpoint for
each signer. The records can agree while the signature times differ.

## Apply a review policy

Pass mode, definition pin, election code, [SVR1 policy](spec/review-policy.md),
left bytes and right bytes in that order. Use `verifyReview` in Swift,
Kotlin, the browser and Node (prepend the executable in Node), or
`verify_review` in Python and Rust. The C entry point
`safevote_verify_review_v1` uses pointer and length pairs and the usual
owned response. Each packet is limited to 16 MiB plus 3417 bytes only
when signed delivery is required. Pass policy bytes separately from
both records. Never accept an operator-provided policy.

Check for a refusal before decoding the UTF-8 report. A JSON result
confirms agreement. Require `satisfied == true` to claim the chosen
window was met. Source challenges are single-use across sessions.
[Client tests](../scripts/check-clients.sh) compare all five hosts with
the CLI on a missed window, signed SVT1 and SVX1 deliveries and swapped
responses.

## Remote recount

Each host can send `["safevote-1","box-recount",pin,[ticket,rows]]` using its existing byte adapter. Obtain the pin independently, parse the public rows in order and supply an empty array instead of a ticket for a result-only check. Inspect both the verified count and the receipt disposition. [All five host tests](../scripts/check-clients.sh) replay the [sample](../examples/box-1/) and require rejection after changing the claimed total. The 1 MiB request cap still applies. Use the [incremental CLI](box-wire.md#interfaces-and-claims) for larger archives. The new voting flow runs in a browser. The native mobile shells still package the separate practice election.

## Private ballot preparation

For synthetic elections only, call `safevote_seal_v1` in memory with the same buffer ownership and 1 MiB bound as `safevote_eval_v1`. The evidence verifier and CLI deliberately refuse the private operation. Never log its request or send it to an election service.

The canonical compact JSON array is `["safevote-1","box-seal",[pin,config],[voter,revision,marks,draws]]`. Use the checked election configuration and independent pin. The voter is the public modulus. Revision is a decimal string in 1 through 4294967295. Marks are zero-based decimal strings in contest order, with the implicit blank last. For every choice including blank, draw four independent uniform nonzero scalars below q in order (encryption nonce, proof witness, simulated challenge, simulated response), then draw one extra witness per contest. Each is 32 bytes in lowercase hex. Use rejection sampling with the platform CSPRNG. Retain only the encryption nonces needed to challenge a discarded draft. The deterministic [test draws](../tests/Seal.lean) are public and predictable.

Check `ok`, `check == "box-seal"`, the election pin and returned body before authorization. Only the unsigned public body is returned with the operation and pin. Keep the voting key under platform control. This operation supplies no constant-time or memory-erasure guarantees. [Proof scope](assurance.md#ballot-preparation)

## Native ownership and execution

Include [safevote.h](../native/safevote.h). Pass a byte pointer, its length and two output slots to `safevote_eval_v1`. Null input with length zero is an empty document and produces a wire error. On status 0, inspect the JSON `ok` field, consume exactly the returned length and call `safevote_free_v1` once. The returned bytes have no trailing NUL. With valid output slots, a transport error clears both slots. Oversized native requests return status 2 before input copying.

The bridge initializes Lean once per process and attaches calling POSIX threads. Concurrent calls have independent requests and responses. Keep the library loaded for the process lifetime, including until its calling threads have exited. The host build assumes SafeVote controls Lean runtime initialization. Embedding beside another independent Lean runtime owner requires a coordinated initializer. The core performs no file, device, clock or network I/O.

## Host clients

| Host | Entry point | Integration |
| --- | --- | --- |
| Swift | [SafeVote.evaluate(Data) and SafeVote.seal(Data)](../clients/swift/SafeVote.swift) | Import the supplied [Clang module](../native/module.modulemap) and link the native library. The wrapper copies response bytes into Foundation Data. |
| Kotlin/JVM | [SafeVote.evaluate(ByteArray) and SafeVote.seal(ByteArray)](../clients/kotlin/SafeVote.kt) | Compile the [JNI bridge](../clients/kotlin/safevote_jni.c) against JNI and the C header and link it to SafeVote. The host smoke test builds and loads both libraries. |
| Rust | [evaluate and seal](../clients/rust/safevote.rs) | The wrapper accepts a byte slice, copies the result to a Vec, and releases the native allocation. It uses the standard library. |
| Python | [SafeVote](../clients/python/safevote.py) | Pass an absolute path to the shared library. `evaluate` accepts a JSON-compatible request, `evaluate_bytes` accepts wire bytes and `seal_bytes` accepts the private preparation packet. |
| TypeScript on Node | [evaluate](../clients/typescript/safevote.ts) | Supply the executable path and a Uint8Array. The adapter uses a synchronous local subprocess. Use a worker when integrating with an interactive host. |

The client checks compile or load each wrapper, then compare responses to shared fixtures for the plaintext tally, ElectionGuard context and remote ballot replacement. Every host also sends a changed manifest and a replayed ballot and checks the error. To preserve the digest across clients, pass the original manifest file bytes as hex chunks. Lean performs the hashing. [Client checks](../scripts/check-clients.sh) · [Wire contract](wire.md#electionguard-210-context)

```sh
make clients                         # all five host toolchains
scripts/check-clients.sh python rust # selected hosts, after make build native
```

The checks use Python 3, Swift with Foundation, Rust with edition 2024 support, Node with native type stripping, and Kotlin with a JDK. On macOS, `brew install kotlin` installs the compiler and OpenJDK. The smoke test locates that JDK automatically. Elsewhere set `JAVA_HOME` to the JDK and put `kotlinc` on PATH. An explicit `JAVA_HOME` always wins. All five adapters were exercised on macOS arm64. The Linux core tests exercise the Python binding after moving the pair to a fresh folder. The other four clients still need Linux coverage.

## Device and browser targets

For iOS, compile the Lean-generated C and matching runtime for each supported device and simulator ABI, link them behind the C header, then exercise the vectors from Swift on-device. For Android, package matching native libraries per NDK ABI and load the JNI bridge from the Kotlin wrapper. Target builds must also check runtime size, threading, allocation failure behavior, and handling of sensitive memory. The plaintext reference path offers no memory-erasure guarantee.

The practice desk ships a SwiftUI host, a Kotlin Android host and a standalone browser interface. The macOS build links the Lean C ABI. The supplied iOS Simulator build and Android APK run the independent Web Crypto verifier locally. Both mobile hosts can select a linked native runtime once one has been built for that target. The [WebAssembly build](../wasm/README.md) already runs the voter and rehearsal clients. Porting the separate practice desk requires its own vectors and WebView tests. [Build and run the practice desk](../ui/README.md)

## Private Format 2 test sessions

Use the [private test header](../native/safevote_draft.h) and the
[shared Lean adapter](../SafeVote/Format2/PrivateDraft.lean) for synthetic
elections only. This interface has no live mode. It is never exposed
through the public verification CLI. The ordinary voter service still
uses `sv-box-1`.

To display the ballot, call `safevote_draft_present_v1` with the two pins,
handle, current credential and pre-close SVA1 evidence. Swift, Kotlin,
Python and Rust expose `present` alongside the session entry points below.
The [presentation schema](spec/private-choices.md#ballot-presentation)
defines the returned UTF-8 JSON. Check for a logical refusal first.
Free the native output with `safevote_free_v1`. Presentation creates no
draft handle.

Call `safevote_draft_refresh_v1` or `refresh` in any of the four bindings
with the same five fields followed by the next SVA1 packet. Each history
has its own 16 MiB cap. The result has the same ownership as `present`.
[Lean checks both histories](spec/private-choices.md#checking-a-later-history)
and requires the old entries to be an exact prefix. The call neither
consumes nor updates a live draft. Cancel an obsolete draft and clear
the selections on failure or change. Check freshness independently.

For a [replacement voting key](spec/private-choices.md#explicit-credential-replacement),
call `safevote_draft_reissue_v1` with the six refresh fields followed by
the replacement public credential (at most 1 MiB). Swift and Kotlin call it
`checkReissue`, Python and Rust use `check_reissue`. Lean requires a strict
extension of the witnessed history and a different authorized credential ID
for the same voter. The result is a refusal or the new presentation, with
the same ownership as `present`. This call issues no key and transfers no
draft. Discard the old review and selections, ask the voter to restart and
begin a fresh session with the replacement credential and later evidence.

Native callers can use `safevote_draft_select_v1` to prepare from the
[interactive selection envelope](spec/private-choices.md#interactive-selection).
It has the argument order and ownership rules of `safevote_draft_begin_v1`
below. Its sixth field is compact UTF-8 JSON instead of canonical CBOR.
Hash the original presentation bytes before rendering, keep that digest
with the choices and supply the rows in screen order. Do not parse and
re-serialize the presentation for hashing. Use a JSON writer with no
whitespace and no slash escaping. The native bindings take the envelope
as bytes. The browser helper hashes and frames its input in the bridge.
In both cases Lean verifies the binding and orders the contests.

To prepare from canonical CBOR and sign a synthetic ballot, proceed as follows.

1. Call `safevote_draft_begin_v1` with the definition pin, election code,
   public handle, canonical current credential, fresh 32-byte seed,
   [named choices](spec/private-choices.md) and witnessed pre-close SVA1
   evidence. Use the three distinct output slots for handle, bytes and
   length. Treat input buffers as private, including on refusal.
2. Review the exact signing bytes returned alongside the tracker. Only a
   successful review grants a handle. The platform holds the signing key.
   Sign the full input under `sv2/mldsa65-p384/ballot-header`.
3. Cancel if review is abandoned or a current prefix cannot be obtained.
   Otherwise call `safevote_draft_finish_v1` with the handle, independent
   pins, refreshed SVA1 evidence and signature. Any attempt consumes the
   token, including malformed inputs. The first of concurrent attempts
   wins. Later calls cannot produce a second ballot.
4. Inspect the transport status first. On status zero inspect the exact
   response bytes and free them with `safevote_free_v1`. Release each
   owned draft once with `safevote_draft_free_v1`, after every user of
   that handle has returned. Releasing an unfinished draft discards it.

| Response | Bytes |
| --- | --- |
| Review | ASCII `SVP1`, tracker (32), signing input through EOF |
| Candidate | ASCII `SVB1`, framed log entry, framed signed header, framed credential, part count, each framed encrypted part |
| Cancel | ASCII `cancelled` |
| Logical refusal | ASCII `refuse ` followed by the error code |

Frame lengths and the count are unsigned 32-bit big-endian. No trailing
NUL or newline. A candidate carries no delivery, inclusion or counting
guarantee. No constant-time execution or secure erasure guarantee is
provided. `make draft-native-test` exercises the signed reissue fixture,
bad inputs, memory ownership and concurrent consumption.

## Private session bindings

Run `make draft-clients` to build the native library and run the same
signed test through every private binding. For a subset, run `make native`
then `./scripts/check-draft-clients.sh swift kotlin`, for example. These
tests run on the host OS. They do not exercise iOS or Android hardware.

| Host | Start from CBOR or display order | Lifetime |
| --- | --- | --- |
| [Swift](../clients/swift/TestDraft.swift) | `SafeVote.TestDraft.begin` or `SafeVote.TestDraft.select` | A ready object owns the review. Copies share one handle. ARC releases it. |
| [Kotlin](../clients/kotlin/SyntheticDraft.kt) | `SyntheticDraft.withReview` or `SyntheticDraft.withSelection` | Complete or cancel inside the callback. Returning or throwing releases the handle, even if a reference escaped. |
| [Python](../clients/python/safevote_draft.py) | `SyntheticDrafts(library).begin` or `SyntheticDrafts(library).select` | Use the returned draft as a context manager. Refusals are bytes. Close an abandoned draft. |
| [Rust](../clients/rust/safevote_draft.rs) | `safevote::draft::begin` or `safevote::draft::select` | Ship both Rust files. Finish and cancel consume ownership. Dropping an unused draft releases it. |
| [Browser](../wasm/README.md#private-format-2-review) | `beginDraft` or `beginSelection` | One dedicated worker per review. Abort the worker if the user leaves. |

The [fixture](../tests/draft-fixture.ts) contains only synthetic data.
Each host must reproduce the expected signing input, tracker and complete
candidate through both entry points. The interactive path must also
refuse a stale presentation digest. Refresh tests cover equal histories,
a signed amendment, rollback and a ballot slot that became occupied. Completion checks for an intervening
change to the witnessed prefix.
The platform supplies its own fresh seed for each new draft. The fixture's
fixed seed and signature are for known-answer tests only.
