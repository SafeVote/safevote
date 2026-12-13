# Calling the Lean core

The five public clients verify **Format 2** evidence. Swift, Kotlin, Rust and Python use operation-specific functions in the [native C interface](../native/safevote.h). The Node TypeScript client invokes the same Lean checks through the local executable.

The `_v1` suffix identifies the **C ABI revision**. All five bindings accept Format 2 election records.

```sh
make native
```

The [native build](../scripts/build-native.sh) reads the Lean initializers in the [C bridge](../native/safevote.c). The [import checker](../scripts/check-format2-imports.lean) follows their transitive imports and lists the required `SafeVote` modules in sorted order. The linker uses those module objects, the `Hash` static archive and the pinned toolchain’s shared Lean runtime. This includes the public verification and private test draft entry points. Building the full `SafeVote` archive is unnecessary for the host library.

The result is `build/libsafevote.dylib` on macOS or `build/libsafevote.so` on Linux. Keep the library and its sibling runtime (`libleanshared.dylib` on macOS or `libleanshared.so` on Linux) together in a trusted folder. The library searches its own directory for the runtime. A distributable mobile build will need a runtime built for its target CPU, operating system and SDK. The host binary, code signatures and run paths are platform-specific.

The [build manifest](reproducible-builds.md#what-the-check-covers) lists the host library and runtime together under `native`. The `verifier` part covers only the executable used by Node.

## Browser and device policy

Use the [shared Lean core](shared-core.md) for verification. Browser clients run Lean WebAssembly in workers. For synthetic elections, a separate [private Format 2 session](#private-format-2-test-sessions) prepares a draft in memory with fresh randomness supplied by the host. Keep choices and seeds out of public verification requests.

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

Run `make clients` on a development host. These tests exercise Swift and the Kotlin JVM binding on the host. The [iOS simulator comparison](native-arithmetic.md#run-the-swift-draft-in-the-ios-simulator) runs the Swift draft against three native arithmetic builds. Mobile packaging and physical device tests remain open.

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

Run `scripts/check-clients.sh --witnessed-platform` after building the CLI and native library to compare the [same witnessed WebAuthn ballot](spec/14-test-vectors.md#witnessed-platform-ballot) across all five bindings. The positive case returns the admitted tracker. A genuine assertion for a different tracker must return `refuse credential.webauthn`.

## Recover a lost reply

Pass the [saved submission and witnessed history](spec/submission-wire.md#check-an-interrupted-submission)
to `safevote_check_pending_v1` in C, `check_pending` in Python or Rust,
or `checkPending` in Swift, Kotlin, Node or the browser. Use the same two
pins as for the admission audit. The combined input limit is 33,554,504
bytes. The developer profile accepts test mode only. Node returns a promise
and sends the private packet to the local verifier through standard input.

Handle `refuse <code>` before parsing JSON. A successful reply contains
`position`, `revision`, `size`, `root` and two findings.

- **What took the saved position?** `status` is `pending` if the history ends
  just before it, `exact` if the signed submission matches there, or
  `occupied` if something else took that position.
- **What happened to the ballot in this history?** `resolution` is `seen` if
  the tracker appears anywhere, `displaced` if another ballot used the same
  voter’s revision, `changed` if the voter’s current credential differs,
  or `unresolved` if none applies. The verifier checks in that order.

To issue a receipt, request the [receipt decision](spec/submission-wire.md#check-an-interrupted-submission)
with the expected revision and the source of the evidence. Lean returns
`confirmed: true` for the exact saved ballot at that revision. A cast
response must cover precisely one append. A separately retrieved service
history can have grown past it. A later admission or a new signature on the same statement can
produce `occupied` with `seen`. Keep the private packet whenever the check
does not confirm an exact match, including refusals and interruptions.
A later reissue can restore the original credential. A used revision stays
used in every valid extension of this history.

Check the [final record](#check-final-ballot-status) to learn whether the ballot
counted. The [client tests](../scripts/check-clients.sh) run the same
[35 cases](../tests/pending-fixture.ts) across all five bindings, with
26 reports and nine refusals.

### Compare two histories for the same saved ballot

Keep the first verified finding before seeking another copy. Give the
[paired check](spec/submission-wire.md#compare-two-histories-after-an-interrupted-submission)
the same two trusted pins. Only test mode is supported. Pass one private input buffer with
the saved position, root and tracker, the framed signed ballot, the framed
first history and the second history through EOF.

| Host | Paired check |
| --- | --- |
| C | `safevote_check_pending_pair_v1`, with the same arguments and ownership as `safevote_check_pending_v1` |
| Swift | `try SafeVote.checkPendingPair(mode: .test, definitionPin: pin, electionCode: code, evidence: input)` |
| Kotlin | `SafeVote.checkPendingPair(SafeVote.Mode.TEST, pin, code, input)` |
| Rust | `safevote::check_pending_pair(Mode::Test, &pin, &code, &input)` |
| Python | `api.check_pending_pair("test", pin, code, input)` |
| Node | `await checkPendingPair(executable, "test", pin, code, input)` |
| [Browser worker](../wasm/README.md#compare-two-witnessed-histories) | `await verifier.checkPendingPair("test", pin, code, input)` |

The three packets each allow 16 MiB. The complete input allows 50,331,724
bytes excluding the pins. Handle `refuse <code>` before decoding the
UTF-8 reply as JSON (640 bytes maximum). Both histories must verify.
On refusal or transport failure, keep the saved packet and the earlier
finding. The paired call returns no partial finding.

Inspect `relation` alongside the full `first` and `second` reports. A
`fork` identifies the first differing log position in `firstDifference`,
even when both histories contain the same tracker. For `same`, `first-shorter` and
`second-shorter`, the overlapping entries agree and `firstDifference`
is `null`. Neither agreement nor length establishes freshness or source
independence. The result gives no permission to cast a new ballot.

### Authenticate an observer’s copy

Get the **observer code** independently of the [signed file](spec/observer-history.md).
Decode its 64 lowercase hexadecimal digits to 32 raw bytes and prepend them to
the complete `.svj` file. Supply this `input` (up to 16,785,448 bytes) and the
two trusted election pins separately. All paths use the same Lean check.

| Host | Test election call |
| --- | --- |
| C | `safevote_verify_observer_history_v1` with the same arguments and ownership as `safevote_check_pending_pair_v1` |
| Swift | `try SafeVote.verifyObserverHistory(mode: .test, definitionPin: pin, electionCode: code, evidence: input)` |
| Kotlin | `SafeVote.verifyObserverHistory(SafeVote.Mode.TEST, pin, code, input)` |
| Rust | `safevote::verify_observer_history(Mode::Test, &pin, &code, &input)` |
| Python | `api.verify_observer_history("test", pin, code, input)` |
| Node | `await verifyObserverHistory(executable, "test", pin, code, input)` |
| [Browser worker](../wasm/README.md#authenticate-an-observers-copy) | `await verifier.verifyObserverHistory("test", pin, code, input)` |

Only the exact UTF-8 reply `{"check":"authenticated"}` confirms the file.
Keep one snapshot through verification and comparison. On success, give the
paired check the entire SVA1 remainder of that snapshot as its second history.
On refusal or transport failure, preserve the first result and ask the voter
to check the code and file. A signed time remains the observer’s claim.

For a [time check](spec/observer-history.md#check-recency), prepend three
unsigned 64-bit big-endian values in seconds to the same input. Supply the
current Unix time, the maximum age and the permitted future skew in that
order. Each is at most 2⁵³ − 1. The packet limit is 16,785,472 bytes.
Use `safevote_assess_observer_history_v1` in C, `assess_observer_history`
in Rust or Python and `assessObserverHistory` in Swift, Kotlin, Node or
the browser. The argument order stays the same.

Both `{"check":"recent"}` and `{"check":"outside-window"}` authenticate the
copy. Only the former puts the observer’s collection and a quorum of witness
signatures within the requested window. Compare either copy with the saved
ballot. An authenticated time cannot establish that a copy is the latest.

Run `make poll-cli native` and `./scripts/check-clients.sh --observer` for
the five host bindings. This test needs OpenSSH and Python as described
in the [development guide](development.md).

### Check an election-office approval

In test mode, Node and the browser can obtain an observer code from a
[signed office handout](spec/observer-history.md#election-office-notice).
Get the current SHA-256 fingerprint independently. Prepend its 32 raw
bytes to the exact JSON file, including its last newline. Supply the
result (at most 8,224 bytes) as `input`.

- Node uses `await verifyObserverApproval(executable, "test", pin, code, input)`.
- The browser uses `await verifier.verifyObserverApproval("test", pin, code, input)`.

Only a successful `observer-approval` report can supply the observer code.
Show its identity, source, revision and observer code for review. Match
the identity and source to the signed observer file and authenticate that
file with the reviewed code. A refusal or transport failure leaves the
saved ballot untouched. Native clients can still use a separately trusted
observer code directly.

## Check opening evidence

Build the [offline opening checker](../ui/opening/README.md) with
`make wasm-opening` and open `build/wasm/opening.html` in your browser.
Choose the expected mode and obtain both codes independently of the file.
Run `make opening-examples` for test snapshots and their sample codes.

Supply the mode, original definition pin, election code and [SVO1 packet](spec/opening-wire.md).
The C function is `safevote_verify_opening_v1`. Python and Rust expose
`verify_opening`. Swift, Kotlin, Node and [both browser APIs](../wasm/README.md#check-witnessed-opening-evidence)
expose `verifyOpening`. The packet limit is 16 MiB. Check for `refuse <code>`
before decoding the returned UTF-8 bytes as JSON.

The report identifies the witnessed checkpoint. Read `quorum` to see whether
enough distinct guardians demonstrated that they held their shares. Read each
zero report's `size` to see how many initial entries the canvass team checked.
A report can appear later in the log than the prefix it covers. A verified
snapshot can have fewer guardians than the threshold. Reaching quorum
does not itself authorize voting.

After `make build native`, run `./scripts/check-clients.sh --opening` for
the five host bindings. Append a client name such as `swift` to check just
that client. The same cases run in the full `make clients` suite.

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

## Recount an open election

For a test election with an [SVU1 record](spec/file-exports.md#svu1-transport),
supply the original definition pin and election code independently. Lean verifies
the close, the sum counts, the shuffles and the guardian openings. It checks
the opened records against the signed open counts and compares their mark totals
with the sum counts. The [report](../SafeVote/Format2/OpenTallyReport.lean)
gives the number of counted ballots and the open contests. Each contest has an
`id`, column `totals` and a `writeIns` list of names and vote counts.

| Host | Recount a test election |
| --- | --- |
| Swift | `try SafeVote.verifyOpenTally(mode: .test, definitionPin: pin, electionCode: code, evidence: packet)` |
| Kotlin | `SafeVote.verifyOpenTally(SafeVote.Mode.TEST, pin, code, packet)` |
| Rust | `safevote::verify_open_tally(Mode::Test, &pin, &code, &packet)` |
| Python | `api.verify_open_tally("test", pin, code, packet)` |
| Node | `verifyOpenTally(executable, "test", pin, code, packet)` |
| [Browser worker](../wasm/README.md#recount-a-signed-open-election) | `await verifier.verifyOpenTally("test", pin, code, packet)` |

The [C interface](../native/safevote.h) exports `safevote_verify_open_tally_v1`.
The SVU1 input limit is 82 MiB excluding the two pins. The reply limit is
16 MiB. Inspect the returned UTF-8 bytes for `refuse <code>` before parsing
JSON. Live mode returns `refuse invalid-arguments`. Ordinary SVT1 records
still use `verifyTally` with their own 16 MiB limit.

Run `./scripts/check-clients.sh --wire-open-tallies` after `make build native`
for the [shared cases](spec/wire-client-matrix.md#open-count-replay).

## Check a receipt after a rule change

With the original definition pin and election code, call `verifyAmendedReceipt` in Swift, Kotlin, Node or the browser, or `verify_amended_receipt` in Python or Rust. C exposes `safevote_verify_amended_receipt_v1`. In test mode, pass the tracker's 32 bytes, the saved revision (four bytes, big-endian), and the signed SVX1 final record together as the evidence argument. Keep this check on the voter's device. [Input format and five possible outcomes](spec/amended-tally-wire.md#check-a-saved-voter-receipt)

A successful recount tells the voter which contests from that receipt contributed to the result. The [cross-client fixtures](../tests/clients/amended-receipt.ts) cover all five statuses and four refusals, including a signed incorrect total and a caller-supplied pin that differs from the record.

## Look up one saved receipt locally

A voter can check whether their ballot counted using their saved receipt, the signed final SVT1 record and the election’s independently trusted definition pin and election code. Run the check on the voter’s device. Lean verifies both closes and the full count before looking up the receipt.

Build `packet` from the tracker’s 32 raw bytes, the revision from 1 to 256 as a four-byte unsigned big-endian integer, and the original SVT1 bytes. The record may occupy up to 16 MiB. The 36-byte selector and the two separate 32-byte pins have their own allowances. The [receipt packet builder](../ui/receipt/request.ts) accepts the hex tracker printed on the receipt.

| Host | Look up an ordinary final receipt |
| --- | --- |
| Swift | `try SafeVote.verifyReceiptLookup(mode: .test, definitionPin: pin, electionCode: code, evidence: packet)` |
| Kotlin | `SafeVote.verifyReceiptLookup(SafeVote.Mode.TEST, pin, code, packet)` |
| Rust | `safevote::verify_receipt_lookup(Mode::Test, &pin, &code, &packet)` |
| Python | `api.verify_receipt_lookup("test", pin, code, packet)` |
| Node | `await verifyReceiptLookup(executable, "test", pin, code, packet)` |
| Browser worker | `await verifier.verifyReceiptLookup("test", pin, code, packet)` |

On success the UTF-8 JSON contains `status`, the signed checkpoint’s `root` and `size`, and any `unchecked` fingerprint names. Show those names with the result. A missing tracker yields `missing`. A tracker paired with the wrong revision yields `mismatch`. A failed record check returns `refuse <code>`. Live mode returns `refuse invalid-arguments`.

The [C interface](../native/safevote.h) exposes `safevote_verify_receipt_lookup_v1`. A zero ABI status delivers owned response bytes, including a possible Lean refusal. Read the returned length and release the buffer with `safevote_free_v1`. The native bridge clears its owned request copy, and the Kotlin JNI bridge clears its own copy before freeing it. Applications manage their original packet. Node sends the packet to the local verifier on standard input. The equivalent CLI invocation is `safevote verify-receipt-lookup test PIN CODE`.

For an open count, keep the same 36-byte selector and append the complete
SVU1 file, up to 82 MiB. Use the same argument order as the ordinary call
above with `verifyOpenReceipt` in Swift, Kotlin, Node or the browser and
`verify_open_receipt` in Rust or Python. C exposes
`safevote_verify_open_receipt_v1`. The CLI reads the request on standard
input with `safevote verify-open-receipt test PIN CODE`. Keep the tracker
and revision out of process arguments and logs.

The signed checkpoint covers the entire open tally, including the
shuffle and the checked openings. Lean returns the same four response
fields as an ordinary lookup. Any unchecked fingerprint names from both
closes, sums and open counts travel with the result. Use
`./scripts/check-clients.sh --open-receipt` after `make build native` for
the [nine cross-client cases](spec/wire-client-matrix.md#open-receipt-replay).

The evidence a voter has determines which lookup to use.

| Evidence | What Lean checks | Possible outcomes |
| --- | --- | --- |
| [SVA1](../SafeVote/Format2/AdmissionReceipt.lean) | Witnessed admissions through the checkpoint. Node exposes `verifyAdmissionReceipt`, and the CLI offers `verify-admission-receipt`. | `present`, `missing`, `mismatch` |
| [SVT1](../SafeVote/Format2/Receipt.lean) | Both closes and the full count. | `counted`, `excluded`, `missing`, `mismatch` |
| [SVU1](../SafeVote/Format2/OpenReceipt.lean) | The full open count and signed sum checks, then the selected ballot’s status. | `counted`, `excluded`, `missing`, `mismatch` |
| [SVX1](../SafeVote/Format2/AmendedReceipt.lean) | The amended count and the contest parts retained from this ballot. | `selected`, `selected-empty`, `excluded`, `missing`, `mismatch` |

After `make build native`, run `./scripts/check-clients.sh --witnessed-platform` to replay the mixed-credential election through the five host bindings. Its enrolled voter switches to a WebAuthn credential and casts one ballot. The fixture fixes the city totals at `[1, 0]` and the final checkpoint size at 12. The saved tracker and revision 1 give `counted`, an absent tracker gives `missing`, and revision 2 for the saved tracker gives `mismatch`. A different election code gives `refuse lock.code`. [Retained signed fixture](../tests/fixtures/webauthn-final.txt.gz) · [Cross-client replay](../scripts/check-clients.sh) · [Ordinary receipt cases](../tests/format2-receipt-cases.ts)

## Check final ballot status

For an SVT1 **test** record, use the same arguments as the recount above.
Call `verifyDisposition` in Swift, Kotlin, Node and the browser or
`verify_disposition` in Python and Rust. The C entry point is
`safevote_verify_disposition_v1`. Live mode is refused. The [report](spec/tally-wire.md#check-which-ballots-counted)
adds every ballot’s log position, revision, tracker and counted flag.
Compare the saved tracker and revision with a unique row. A missing tracker
means the record cannot confirm that ballot. A false counted flag alone
does not tell you why a recorded ballot was excluded.

Run `make verify` to check [both sample receipts](../examples/sv2/rehearsal/).
The [offline example](../scripts/verify-example.ts) passes the standalone
Format 2 executable `safevote` to the Node binding.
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

## Native ownership and execution

Choose the function in [safevote.h](../native/safevote.h) that matches the evidence type. Pass each byte buffer with its length and supply both output pointers. Check the operation’s size bounds before copying the input. Status 0 means a reply is available. A reply can still be a refusal. Consume exactly the returned length. There is no trailing NUL.

**Return the original reply pointer to `safevote_free_v1` in the same library exactly once.** The [C bridge](../native/safevote.c) uses a private length header to clear the allocation before freeing it, including on logical refusal. Never pass an interior pointer or use the system allocator to release a reply. Inputs remain yours.

With valid output slots, a transport error clears both slots. Status 1 indicates an invalid argument and status 2 an oversized input.

The bridge initializes Lean once per process and attaches calling POSIX threads. Concurrent calls have independent requests and responses. Keep the library loaded for the process lifetime, including until its calling threads have exited. The host build assumes SafeVote controls Lean runtime initialization. Embedding beside another independent Lean runtime owner requires a coordinated initializer. The core performs no file, device, clock or network I/O.

## Host clients

| Host | Entry point | Integration |
| --- | --- | --- |
| Swift | [SafeVote.verifyRecorded](../clients/swift/SafeVote.swift) | Import the supplied [Clang module](../native/module.modulemap) and link the native library. The wrapper copies response bytes into Foundation Data. |
| Kotlin/JVM | [SafeVote.verifyRecorded](../clients/kotlin/SafeVote.kt) | Compile the [JNI bridge](../clients/kotlin/safevote_jni.c) against JNI and the C header and link it to SafeVote. The host smoke test builds and loads both libraries. |
| Rust | [verify_recorded](../clients/rust/safevote.rs) | The wrapper accepts a byte slice, copies the result to a Vec, and releases the native allocation. It uses the standard library. |
| Python | [SafeVote.verify_recorded](../clients/python/safevote.py) | Construct `SafeVote` with an absolute path to the shared library. Pass the mode, both pins and the original evidence bytes to the method. |
| TypeScript on Node | [verifyRecorded](../clients/typescript/safevote.ts) | Supply the executable path, mode, pins and evidence as shown in the [recording example](#format-2-recording-evidence). The adapter uses a synchronous local subprocess. Use a worker when integrating with an interactive host. |

The [client checks](../scripts/check-clients.sh) compile or load each wrapper and compare replies on shared Format 2 fixtures. These include a [credential replacement](../tests/fixtures/revision.txt) and [signed views of a log](../tests/fixtures/views.txt). The checks exercise both accepted evidence and refusals such as truncated input and a wrong election code. `make clients` also runs the [private session checks](#private-session-bindings) for the four native bindings.

```sh
make clients                         # all five host toolchains
scripts/check-clients.sh python rust # selected hosts, after make poll-cli native
```

The checks use Python 3, Swift with Foundation, Rust with edition 2024 support, Node with native type stripping, and Kotlin with a JDK. On macOS, `brew install kotlin` installs the compiler and OpenJDK. The smoke test locates that JDK automatically. Elsewhere set `JAVA_HOME` to the JDK and put `kotlinc` on PATH. An explicit `JAVA_HOME` always wins. All five adapters were exercised on macOS arm64. The Linux core tests exercise the Python binding after moving the pair to a fresh folder. The other four clients still need Linux coverage.

## Device and browser targets

For iOS, compile the Lean-generated C and matching runtime for each supported device and simulator ABI, link them behind the C header, then exercise the vectors from Swift on-device. For Android, package matching native libraries per NDK ABI and load the JNI bridge from the Kotlin wrapper. Target builds must also check runtime size, threading, allocation failure behavior, and handling of sensitive memory. The synthetic sessions offer no memory-erasure guarantee.

The [offline practice ballot](../ui/README.md) runs the same `build/wasm/draft.html` page in a browser, a SwiftUI WebView on macOS and iOS, or a Kotlin WebView on Android. All three use the [Lean WebAssembly build](../wasm/README.md) without a native bridge. The native client bindings described here are separate from the exercise.

## Private Format 2 test sessions

Use the [private test header](../native/safevote_draft.h) and the
[shared Lean adapter](../SafeVote/Format2/PrivateDraft.lean) for synthetic
elections only. This interface has no live mode. It is never exposed
through the public verification CLI. The [Format 2 voter site](../ui/format2-voter/)
uses the [private Wasm worker](../wasm/README.md#private-format-2-review)
for the same Lean draft operations. The [Node binding](../clients/typescript/safevote.ts)
has no draft session API.

To display the ballot, call `safevote_draft_present_v1` with the two pins,
handle, current credential and pre-close SVA1 evidence. Swift, Kotlin,
Python and Rust expose `present` alongside the session entry points below.
The [presentation schema](spec/private-choices.md#ballot-presentation)
defines the returned UTF-8 JSON. For a platform voter, `signer` is
`webauthn-es256` and `credentialId` is the SHA-256 digest of the current
credential body in lowercase hex. Hybrid presentations
omit both. Keep this voter-specific view on the device. The authenticator’s
`rawId` comes from the private assignment. Check for a logical refusal first.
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
   successful review grants a handle. A hybrid device signs the full input
   under `sv2/mldsa65-p384/ballot-header`. For an authorized platform key,
   use the 32 tracker bytes as the WebAuthn challenge and request user
   verification for `vote.example.test`. [Assertion format](spec/private-choices.md#session)
3. Cancel if review is abandoned or a current prefix cannot be obtained.
   Otherwise call `safevote_draft_finish_v1` with the handle, independent
   pins, refreshed SVA1 evidence and the composite signature or encoded assertion. Any attempt consumes the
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
guarantee.

### What gets cleared

The native bridge borrows your input buffers for the call. Each pin, voter
handle and fresh seed is 32 bytes. Allow at most 1 MiB per credential,
160 KiB for the choices or selection envelope, 16 MiB per history and
4,213 bytes for the signing response. Lean requires exactly 3,405 bytes for
a hybrid signature and verifies a platform assertion against its own format
and bound.

The bridge keeps a reference to its Lean copies of the voter handle,
credentials, seed, choices or selection envelope, and signature. At release
it overwrites these copies and the Lean draft replies **only when it owns
them exclusively**. It leaves shared values unchanged. The C draft handle and
the [separately allocated reply](#native-ownership-and-execution) have
independent lifetimes. Each is cleared by its own release function.

Keep caller-owned inputs and returned values private, even after a refusal
or exception. Clear mutable buffers when finished and avoid retaining extra
copies. Neither the bindings nor the bridge can guarantee complete erasure
of shared values, runtime copies or intermediate computations. These
checks provide no constant-time guarantee.

Run `make draft-native-test` for the signed reissue, refusal and concurrent
consumption tests. The [C cleanup test](../tests/test_native_clear.c)
inspects storage before release and checks that shared bytes survive.
The [Python lifetime tests](../clients/python/test_draft_cleanup.py)
use a simulated library to check cleanup on errors and interruptions.

### Inspect the Swift and Kotlin bridges

After building the native library, run the two host probes with a signed test ballot.

```sh
./scripts/check-draft-clients.sh swift-cleanup kotlin-cleanup
```

Add `--private-hacl` before the probe names to use the [private desktop build](shared-core.md#try-the-private-arithmetic-in-the-desktop-library). Each probe recompiles a test bridge and inspects its allocations immediately before release. Each also runs a deliberately incomplete clear and requires the observer to catch it.

- The [Swift test](../tests/clients/SwiftDraftTest.swift) keeps the original review buffer alive past the draft handle’s release. The [observer](../tests/clients/swift-cleanup.c) checks the handle and the full reply allocations, including completion, cancellation and review allocation failure.
- The [Kotlin test](../tests/clients/JniCleanup.kt) checks caller arrays while the [JNI observer](../tests/clients/jni-cleanup.c) inspects the native copies. It injects allocation failures at all seven selection inputs and four finish inputs.

The [Ubuntu 24.04 and 26.04 run](https://github.com/SafeVote/safevote/actions/runs/48806063493) passed both probes with private HACL*. Each host checked the four library hashes again after the tests. Both pairs stayed unchanged.

The probes cover the instrumented host bridges. Swift and JVM copies, other runtime storage and physical phone builds require separate checks.

## Private session bindings

Run `make draft-clients` to build the native library and run the same
signed test through every private binding. For a subset, run `make native`
then `./scripts/check-draft-clients.sh swift kotlin`, for example. These
tests run on the host OS. They do not exercise iOS or Android hardware.

| Host | Start from CBOR or display order | Lifetime |
| --- | --- | --- |
| [Swift](../clients/swift/TestDraft.swift) | `SafeVote.TestDraft.begin` or `SafeVote.TestDraft.select` | References share one handle. The draft keeps its review after finish or cancel. ARC releases the handle when the draft is deallocated. |
| [Kotlin](../clients/kotlin/SyntheticDraft.kt) | `SyntheticDraft.withReview` or `SyntheticDraft.withSelection` | Complete or cancel inside the callback. Returning or throwing releases the handle, even if a reference escaped. |
| [Python](../clients/python/safevote_draft.py) | `SyntheticDrafts(library).begin` or `SyntheticDrafts(library).select` | Check for a refusal returned as `bytes`. Use a ready draft as a context manager, or call `close()` if abandoned. |
| [Rust](../clients/rust/safevote_draft.rs) | `safevote::draft::begin` or `safevote::draft::select` | Ship both Rust files. `finish` and `cancel` consume the draft. Dropping it also releases the handle and review. |
| [Browser](../wasm/README.md#private-format-2-review) | `beginDraft` or `beginSelection` | One dedicated worker per review. Abort the worker if the user leaves. |

**Python.** Read `draft.tracker` and `draft.signing_input` before calling
`finish()`, `cancel()` or `close()`. Each read copies just that field from
the native review under a lock. Finish, cancel and close release both
the native review and the handle. This includes a finish that fails local
field validation. Once consumed or closed, both
properties raise `ValueError`. A later finish or cancel returns
`b"refuse session.consumed"`. Repeated close is harmless. Previously
returned immutable `bytes` remain with the caller.

**Rust.** The draft owns the native review. `tracker()` and `signing_input()`
borrow slices from it. Copy only what you need beyond the draft’s lifetime.
You own the input slices’ backing storage and any returned `Vec<u8>`.

**Swift.** The binding borrows the input buffers and hands each native
reply to Foundation `Data` with a custom deallocator. The original allocation
is cleared when Foundation releases it. A retained review can outlive the
draft. The caller controls copies such as `tracker` and `signingInput`.

**Kotlin.** The [JNI bridge](../clients/kotlin/safevote_draft_jni.c)
clears its bounded input copies, including those made before a later field
fails validation. It installs the session handle before copying the review
into a JVM array and releases the native reply even if the copy fails.
Your input arrays, the callback’s review array and any returned arrays
remain yours. Clear them after their last use, including on exceptions.

The [fixture](../tests/draft-fixture.ts) contains only synthetic data.
Each host must reproduce the expected signing input, tracker and complete
candidate through both entry points. The interactive path must also
refuse a stale presentation digest. Refresh tests cover equal histories,
a signed amendment, rollback and a ballot slot that became occupied. Completion checks for an intervening
change to the witnessed prefix.
The platform supplies its own fresh seed for each new draft. The fixture's
fixed seed and signature are for known-answer tests only.
