# SafeVote in WebAssembly

The Format 2 voter site and developer rehearsal run two portable Lean modules. [`draft.wasm`](#private-format-2-review) prepares private test ballots and [`format2.wasm`](#use-the-experimental-format-2-verifier) checks public evidence. The TypeScript adapters handle requests and replies. Lean applies the election rules. Lake emits C and the WASI SDK compiles it with the Lean runtime and single-threaded shims. Separate benchmarks and browser parity tests share the `sv-box-1` ballot and recount definitions with `safevote-reference`. They compare portable arithmetic with [pinned HACL*](#test-the-hacl-power-operation) for bounded 4096-bit group powers.

## Incremental builds

`make dev-cores` builds the public verifier and private draft modules in sequence because they share a compiler cache. Each has its own Lean entry point and C adapter. A change to either adapter rebuilds only its module. Changes to shared arithmetic rebuild both. The historical record reader, sealing adapter and HACL* test probes are outside the current build inputs.

To see what an edit would rebuild without changing the files, run `make -n -W wasm/draft.c dev-cores` after a successful build. Only the draft command should appear. With `wasm/driver.c` in its place, neither current module should rebuild.

## Try it

Run `make dev` for a temporary synthetic election or `make receipt` to build [the offline receipt checker](../ui/receipt/README.md) for use from disk. The first build downloads pinned dependencies. The local rehearsal embeds the portable `draft.wasm` and `format2.wasm` modules and their workers in one script. The offline checker embeds only the public format 2 module. If a worker cannot start, the operation fails.

`make web` builds the [four Format 2 interfaces](../docs/development.md#pick-a-starting-point). For `sv-box-1` testing, `make wasm` builds the portable reactor in `build/wasm/` and `make wasm-hacl` builds the HACL* reactor in `build/wasm-hacl/`. Both keep their license notices alongside the module.

For the full check set `CHROMIUM` to a Chromium-family executable, run `make browser-engines` once for WebKit and run `make wasm-test`. It checks offline native parity, cancellation and refusal cases, then exercises the receipt checker and developer rehearsal in both engines. The browser accepts only the expected WASI imports. The Format 1 streaming test allows one chunk in flight per worker. The Format 2 public worker accepts one request at a time and can serve multiple requests in a session. Served scripts cover their embedded modules with integrity checks. Local files need separate authentication.

### Format 1 reference tests

For Format 2 device tests, use the [private draft](#time-a-private-test-ballot-on-a-phone) or [signed tally](#test-a-signed-tally-on-a-phone) page. The following streaming and sealing tests exercise the separate `sv-box-1` module.

Run `make wasm-device` for an [offline recount test](benchmark-recount.md#test-on-a-device) or `make wasm-seal-device` for [ballot preparation and the proof check](benchmark-seal.md#run-on-a-device). Both pages use synthetic inputs and live outside the voter site. The browser needs no development tools.

The [whole-election tests](test-limits.ts) stream a synthetic roll of 2,048 keys, three admissions and one replacement through the offline worker. The record exceeds 1 MiB even before the last key. Each browser must match native Lean on the totals, short and overfull rolls, a changed last key, a premature cast and a row after the tally. Separately pinned headers test zero, the maximum unsigned 32-bit roll size and one above it. The maximum declaration alone must end with an incomplete roll. [Lean checks the admission guard](../tests/RecountLimits.lean) at the last available slot and after it fills, without constructing billions of ballots.

The 1 MiB cap applies to each line. The recount client sets no whole-stream byte or time budget by default. The roll and latest ballots consume memory as the election grows. Memory exhaustion can trap at or below the module’s 256 MiB linear memory ceiling. Before real use, [measure](benchmark-recount.md) realistic roll sizes, turnout, replacements and contest widths on the target phones, set per-device budgets and check cancellation and failure without a partial verdict.

See the [backend decision and remaining review](../docs/shared-core.md).

## Private Format 2 review

Use `make wasm-draft-test` for a separate synthetic ballot session. This
builds `build/wasm/draft.wasm` and exercises it in offline Chromium and
WebKit. The public Format 2 verifier runs independently of this module. Its operations are present, refresh, reissue check, begin, select, finish and cancel.

Call [presentDraft](draft-worker.ts) with the trusted binary, bundled
worker source and `{pin, code, handle, credential, evidence}`. It opens
a separate worker and closes it on every outcome. Success returns
`{ok:true,presentation}` with [UTF-8 ballot JSON](../docs/spec/private-choices.md#ballot-presentation).
The wrapper checks the version and mode. The host is responsible for
safe rendering. Begin independently verifies the evidence again.

[refreshDraft](draft-worker.ts) takes those same fields plus `nextEvidence`.
A new worker checks [both histories](../docs/spec/private-choices.md#checking-a-later-history)
under the original pins and returns the second presentation in the same
shape. It has no access to the review worker, selections or seed.

Use [checkReissue](draft-worker.ts) only for a proposed credential change.
Pass the original five fields, `nextEvidence` and `replacement`. Lean
[checks the new authorization](../docs/spec/private-choices.md#explicit-credential-replacement)
and returns the new presentation. Start a fresh review only after explicit
confirmation. The check neither issues a key nor transfers a review.

For interactive selection, use [beginSelection](draft-worker.ts) with
the same worker and module, the original five input fields, `seed`,
the exact `presentation` bytes and `selections` in display order.
[Lean checks the presentation and constructs the choice packet](../docs/spec/private-choices.md#interactive-selection).
A secure browser context with WebCrypto in blob workers is required.
The result has the same lifetime and review operations as `beginDraft`.

[beginDraft](draft-worker.ts) takes trusted module bytes, trusted bundled
[draft-thread.ts](draft-thread.ts) source, input buffers and optional
`{signal, timeoutMs}`. Supply independent 32-byte pins, handle, credential,
fresh 32-byte seed, [named choices](../docs/spec/private-choices.md) and a
pre-close SVA1 packet. Each call owns a new single-threaded worker.
The default 120-second deadline applies per worker operation. The user
may take longer to decide. Always cancel or abort when leaving review.

A successful review exposes `tracker`, `signingInput`, `finish` and
`cancel`. Give the platform the exact signing input after review. Call
`finish({pin, code, evidence, signature})` once, with the current prefix.
A logical refusal returns `{ok:false,error}`. A worker or framing error
rejects the promise and closes the worker. A successful result contains
the same [SVB1 candidate](../docs/clients.md#private-format-2-test-sessions)
as native Lean. Terminate with the abort signal during an in-flight call.
An aborted review must start again with new randomness.

The [guard](draft-lifecycle.ts) refuses hidden starts and terminates
workers when the page becomes hidden, exits or freezes. Pending calls
reject with `AbortError`. A later finish or cancel on a retired review
fails with `session.consumed`. A worker that silently exits during
completion causes a timeout. Returning to the foreground never resumes a
review. Clear any host-side copy of the ballot and disregard a late
platform signature. Real platform prompts that hide the browser would
require a new review under this test policy.

The [test](test-draft.ts) compares the tracker, signing bytes and full
candidate with the independently signed fixture. It exercises changed
and malformed prefixes, a bad signature, concurrent calls, cancellation,
timeouts, malformed worker replies and edits to the original input buffers.
Copies in the worker are cleared where practical. The runtime makes no
secure erasure or constant-time guarantee. This module is for tests only.

### Review an interactive test ballot

Run [`make wasm-practice`](../ui/draft/README.md) and open
`build/wasm/draft.html`. Choose, skip, review or edit on this device.
Each preparation uses a fresh seed. Finishing discards the unsigned
draft. The separate timing page below uses a fixed seed and signature.

### Time a private test ballot on a phone

Run `make wasm-draft-device` and copy only `build/device/draft.html`
to the test device. Open it in a browser that supports workers from
local files. The page contains a public synthetic election, choices,
a deterministic test seed and an existing signature. It has no inputs,
network calls, account, real signing key or storage. Do not substitute
real election data.

Select **Run test** with the page in the foreground. **Display** starts a
worker, checks the prefix and compares the entire presentation with an
independent expected result before showing the test ballot. Its timing
ends at the DOM update, before the browser paints. The sample uses the
amended title and lists “no” before “yes”. **Prepare** includes
worker startup, account verification, sealing and self-check. **Finish**
includes the new replay, signature verification and ballot completion.
It excludes time spent reviewing choices or signing with device hardware.
Preparation and completion share a second worker. Cancel during each phase and retry. Open
**Test details** for the module hash, measured times and whether the full
candidate matched. Record phone model, OS and browser versions separately.

Choose **Run 3 tests** to repeat the whole exercise with fresh workers
for each trial. The three cards show median times. **Test details** gives
the minimum, median and maximum in milliseconds for each phase and for
the entire run, from the display request through comparison of the final
candidate. The median total is measured independently of the phase medians.
Switching away, cancelling or failing a comparison clears the whole batch.
The page measures elapsed time only. Use platform tools for process memory.

`make wasm-draft-device-test` runs [offline tests](test-draft-device.ts)
at 320 CSS pixels in both desktop engines. They check cancellation,
retry, clearing on page exit, freeze and worker failure, and the absence of calls
to storage or camera APIs. This cannot establish phone performance.

## Build

From the repository root, use Python 3.9 or later, Git, and the [pinned Lean toolchain](../lean-toolchain) with `lean` and `lake` on PATH. A first download also uses curl and tar. Run

```sh
python3 wasm/build.py --fetch --format2
python3 wasm/build.py --fetch --draft
```

The script fetches two Git revisions and checks the SHA-256 of the SDK archive before unpacking it. Supported download hosts are arm64 and x86_64 on macOS and Linux. It keeps the dependencies in `build/wasm-deps/`. Subsequent builds can use the local inputs directly.

```sh
python3 wasm/build.py --format2
python3 wasm/build.py --draft
```

For an existing installation, set `LEAN4_SRC` and `LEAN_VIR_SRC` to clean source checkouts at the revisions below and `WASI_SDK_PATH` to the unpacked SDK directory. The local SDK is trusted. The build checks its version file. The archive digest check runs only on downloads. `WASM_JOBS` controls parallel compilation, defaulting to the smaller of ten or the host CPU count.

These commands produce `build/wasm/format2.wasm` and `build/wasm/draft.wasm` with license files beside them. Running `python3 wasm/build.py` without a module flag builds the separate Format 1 reference module `build/wasm/safevote.wasm`. The script prints the SHA-256 of each result. To compare builds, run the build twice from clean checkouts at the same SafeVote commit with the same toolchain and compare the reported digests. Files are compiled into a fresh temporary directory each time. A failed compile or link leaves the previous binary in place.

The generated Lean C files use `LEAN_EMSCRIPTEN` solely for the pinned
header’s wasm32 scalar layout. The runtime and link target remain WASI.
[The layout guard](lean-layout.h) fails compilation if eight bytes would
occupy only one four-byte slot. Rebuild both experimental modules after
updating from an older checkout. Signed checkpoint tests exercise SHA-512
and Keccak constants that the original Merkle-only tests did not cover.

## Use the experimental format 2 verifier

Run `python3 wasm/build.py --fetch --format2` to create `build/wasm/format2.wasm`. This is a separate module for public data. The vector readers run in their own test module.

Use the [worker adapter](format2-worker.ts) for the browser. Bundle [its entry](format2-thread.ts) as a self-contained classic script. The [browser test](test-format2.ts) shows how to obtain the source with esbuild. Supply the trusted script text and authenticated Wasm bytes together. The page must allow Blob workers. No election data supplies executable code.

```ts
import { createFormat2Worker } from "./wasm/format2-worker.ts";

const verifier = await createFormat2Worker(moduleBytes, workerSource, { signal });
try {
  const receipt = await verifier.verifyReceipt(pinnedTrust, entryBytes, index, path, signedNote);
  if (receipt.ok) {
    // The exact entry was included at receipt.index under receipt.root.
    // Compare this checkpoint with earlier observations separately.
  }
} finally {
  verifier.close();
}
```

One worker reuses one Lean instance. Await each request before the next. A concurrent request rejects with `wasm-busy`. Only the supplied byte ranges are copied. The host accepts up to 16 MiB of Wasm and 1,048,576 script code units. Startup and each operation have separate 30-second timers. Set `timeoutMs` to a positive integer through 2,147,483,647 to change that browser timer. Suspended pages can delay timers.

Aborting the session signal rejects outstanding work with `AbortError`, including startup. Closing the session, a timeout, a runtime fault or an invalid reply also terminates the worker. Start a fresh session to continue. An ordinary Lean refusal or an invalid proof leaves the worker usable. The [direct host](format2.ts) remains available for callers that already own an isolated thread. Its checks run synchronously.

- `check` accepts `item`, `prefix`, `token`, `text` or `log-entry`. Lean returns the consumed byte count or a refusal code. Only `prefix` permits trailing bytes. A valid log entry also returns its leaf hash. An entry passing the codec still needs row-type, version, criticality and body checks.
- `verifyReceipt(trust, entryBytes, index, path, note)` checks one canonical log entry against a witnessed checkpoint. Pass the full entry bytes, its zero-based index, the ordered path of sibling hashes and the signed note. Lean applies the same entry limits as the locked log (depth 16 and 65,535 bytes), then checks the pinned policy, signatures, quorum and inclusion. Success returns the checkpoint fields plus the index and leaf hash. A refusal returns its Lean code. Malformed transport inputs such as an unsafe index or a short hash throw. Inclusion alone says nothing about the row body, voter eligibility, later replacement or the final count.
- `verifyCheckpoint(trust, note)` invokes Lean’s [checkpoint policy](../SafeVote/Log/Policy.lean). Supply the independently authenticated origin, intake public key, ordered witness names and public keys as byte arrays, plus the numeric threshold. The signed note cannot supply its own policy. Success returns the tree size, root and zero-based cosigner indices in policy order. Refusal returns the Lean error code. Checkpoints alone do not establish freshness or consistency with an earlier observation.
- The transport allows up to 256 witnesses, names through 255 bytes, public keys through 4,096 bytes, a threshold from 0 to 256 and a note through 1 MiB. Lean enforces the actual key lengths, a positive threshold, key separation within the policy and the composite signatures. The caller remains responsible for the rest of the election definition and separation from other roles.
- `verifyInclusion` and `verifyConsistency(oldSize, newSize, oldRoot, newRoot, path)` check Merkle proofs against supplied roots. Neither establishes signature validity, witness agreement or root trust. Invalid proofs and malformed proof arguments return false.
- The encoding checker accepts at most 1 MiB per input and size limit, depth through 64, nonnegative safe integer tree sizes and indices, and at most 64 proof steps of 32 bytes each. Unsupported encoding operations and out-of-range host inputs throw. These resource bounds do not change the draft. The Lean log-entry wire limit remains 65,535 bytes.

### Recorded ballot evidence

`verifyRecorded(mode, definitionPin, electionCode, evidence)` runs
[the Lean public replay](../SafeVote/Format2/Ceremony.lean). Supply
`"test"` or `"live"` and two independently authenticated 32-byte values.
Never take the expected pins from the evidence provider alone. This is a
research profile even when the declared mode is live.

On success the result contains `ok: true`, the signed ballot’s tracker,
the checkpoint root and a zero-based index. **Compare the tracker with
the voter’s saved tracker** before claiming this was their ballot. Another
valid ballot in the same election has its own valid evidence. Check
freshness and consistency separately. A successful replay says nothing
about later replacement or the final count. On refusal the result contains
`ok: false` and an error code.

For an individual voter, call
`verifyMyRecording(mode, definitionPin, electionCode, evidence, savedTracker)`.
Both the direct and worker clients copy the voter’s 32-byte tracker before
starting verification. The saved copy stays in the calling context. A
valid recording for a different tracker returns
`{ ok: false, source: "host", error: "host.tracker-mismatch" }`.
A refusal by Lean retains its original error code. Treat a mismatch as
a failure to match this receipt. It does not show that the saved ballot
is missing from the log.

Run `make verify-recorded` from the repository root for the native
[positive and negative cases](../tests/test_recorded.ts). For your own
bundle use the same [Lean reader](../SafeVote/Format2/Recorded.lean)
from the command line. Supply both pins as 64 hex digits each.

```sh
.lake/build/bin/safevote verify-recorded test "$DEFINITION_PIN" "$ELECTION_CODE" < evidence.bin
```

Success prints `recorded <tracker> <root> <index>` and exits zero.
A refusal prints `refuse <code>` and exits one. Pass only the binary
evidence on stdin. The [shared fixture](../tests/recorded-fixture.ts)
shows the local transport. Each integer below
is unsigned, four bytes, big-endian. The mode and pins are separate API
arguments. Evidence starts with six integers in this order.

1. Ballot entry index, entry count, ceremony body count.
2. Voter roll index, roll path length, ballot part count.

Then supply each of the following byte strings preceded by its length.

1. Definition, roll head, roll leaf, credential, signed note, lock body,
   ballot header body.
2. All raw log entries in order, followed by all ceremony bodies in order.
3. Roll proof hashes in path order, then the ballot parts in canonical
   contest order.

A bundle with prior ballots or roll amendments appends one history
section. Omit it when both counts are zero. Start with the four ASCII
bytes `SVH1`, then the number of roll amendments in the whole view and
the number of earlier ballot headers before the selected index. Use the
same four-byte integers and length-prefixed byte strings as above.

1. For each amendment supply its zero-based entry index, signed body and
   replacement credential body, in strictly increasing position order.
2. For each earlier ballot in log order supply its header body, credential
   body, part count and parts in canonical order. For another handle the
   credential is empty and the part count is zero. For the selected handle
   supply all the evidence, even if the ballot was later voided.

The section allows up to 256 parts per earlier ballot and 4,096 earlier
parts in total. The [revision fixture](../tests/recorded-fixture.ts) gives
both recordings against the same checkpoint. No trailing bytes are allowed.
The local cap is 4 MiB, 4,096 entries,
256 ceremony rows and commitment cells, 64 siblings and 256 parts.
The [definition profile](../docs/assurance.md#pinned-definition-and-rules)
is further capped at 256 contests, 1,024 options per contest, 2,048 columns,
2³²−1 roll rows, zero write-in bytes and 16,384 derivations. Definition amendments
are still unsupported. This framing is independent of the public
record format.

### Compare two witnessed recordings

Call `verifyExtension(mode, definitionPin, electionCode, earlier, later)` on
the direct client or worker with two nonempty evidence packets, each at
most 4 MiB. Lean replays each packet with the same independent pins and
checks that the locks match and every earlier entry remains byte-for-byte
at its original position. The selected ballots can differ.

Success returns `ok: true`, the 32-byte `earlierRoot` and `laterRoot`, and
the entry counts `earlierSize` and `laterSize`. A rollback or a signed fork
returns `{ ok: false, error: "log.consistency" }`. Equal histories pass.
This compares two supplied views. It cannot establish which view is most
recent or whether a recorded ballot counts. Use a worker to keep the page
responsive during both verifications.

### Check changes to election rules

Keep the original definition pin and election code. Pass the
[SVD1 packet](../docs/spec/definition-wire.md) to
`await verifier.verifyDefinition("test", pin, code, rules)`. Decode the
returned bytes as UTF-8. Handle `refuse <code>` before parsing JSON.
The report identifies each change by log position, including the affected
contest IDs and whether earlier parts count or are void.

For one first recording, pass the larger packet with the roll path, header
and parts to `await verifier.verifyAmendedBallot("test", pin, code, packet)`.
On success, compare `tracker` with the independently saved bytes. The
`root` and `index` describe that recording. A later tally needs separate
evidence. Each request allows 16 MiB of evidence. Both the direct and
worker adapters run the [same tests](test-definition.ts) against native Lean.

### Audit every admission

Call `await verifier.verifyAdmissions("test", pin, code, bytes)` with
the original locked pins and the [SVA1 packet](../docs/spec/admission-wire.md)
for a pre-close checkpoint. The result contains owned UTF-8 bytes with
either a JSON report or `refuse <code>`. The [offline test](test-admissions.ts)
compares the direct and worker APIs against native Lean. It includes
signed ballot histories with a retired credential and an incorrect state.
Each reported ballot was admitted at its own position. Later eligibility
and revision selection require a separate canvass.

### Verify an amended canvass

Use `await verifier.verifyAmendedCanvass("test", pin, code, bytes)` with
the [SVC1 packet](../docs/spec/amended-canvass-wire.md). The verifier
returns owned UTF-8 bytes for the selection report or a refusal. Both
browser adapters enforce the same 16 MiB cap and check the reply against
the log size, state and roster bounds. The [test](test-admissions.ts)
includes three separate signed outcomes and two incomplete fingerprints.

### Recount after amendments

Pass [SVX1 evidence](../docs/spec/amended-tally-wire.md) to
`await verifier.verifyAmendedTally("test", pin, code, bytes)`. The same
method is available synchronously. The adapters check the expected log
size using the nested canvass and the number of appended count rows.
Lean derives surviving parts, products and totals. The result has the
same shape and bounds as the integer recount below.

### Recount a signed integer election

Use `await verifier.verifyTally("test", definitionPin, electionCode, packet)`
on a worker. The synchronous client takes the same arguments. Authenticate
the mode and two 32-byte pins independently. Pass the [SVT1 evidence](../docs/spec/tally-wire.md)
as a `Uint8Array` of at most 16 MiB. The reply is an owned byte array
containing Lean’s UTF-8 JSON report or `refuse <reason>`, without a newline.
The adapter checks reply shape and framing counts. Lean verifies the signed
history, reconstructs the selected products and checks the guardian shares
and totals. Surface unchecked fingerprint names in the result.

The [offline test](test-format2.ts) times one public fixture on each path,
excluding module initialization. It compares bytes against the native CLI,
changes the pins, mode, framing and signed total, then checks that later
calls leave earlier replies intact. The worker terminates on a malformed
reply. The timed fixture has three registrations and two counted ballots.
The same test replays both valid orders and four refusals from the
[two-contest fixture](../tests/districts-fixture.ts) in each browser API. Use larger records and physical phones to estimate capacity.

### Compare two completed elections

Use `await verifier.verifyAgreement("test", definitionPin, electionCode, left, right)`
with two independently obtained [SVT1 packets](../docs/spec/tally-wire.md#compare-two-completed-records).
The direct client accepts the same arguments synchronously. Both return
owned UTF-8 bytes containing `agreed <rootHex> <size>` or `refuse <reason>`.
Both packets are verified in Lean. Equal totals alone cannot establish
that the two signed histories match. Check the freshness of each source
separately.

For two [amended records](../docs/spec/amended-tally-wire.md#compare-two-completed-records),
call `verifyAmendedAgreement` with the same arguments on either client.
The [offline test](test-amended-agreement.ts) covers a common signed
result, a conflicting canvass decision and a failed recount. The worker
compares both expected log sizes to a successful reply.

Each packet is limited to 16 MiB. Allow memory for both originals, the
worker transfer, the Wasm input and the two replays. This byte limit
does not bound total process memory. Two large recounts can exceed the
normal 30-second worker timeout. Treat cancellation and timeouts as
incomplete checks. Never display them as a conflict or a successful count.

### Compare public files offline

`make wasm-compare comparison-examples` builds a self-contained
[comparison page](../ui/compare/README.md) and writes public samples.
Open `build/wasm/compare.html` locally. It includes the verifier, worker,
fonts and notices. The separate benchmark below uses fixed synthetic inputs.

### Inspect signed times on both copies

Use `verifyAgreementReport` for SVT1 or `verifyAmendedAgreementReport` for
SVX1 with the same pair of packets and pins. Both the worker and direct
API return the [report](../docs/spec/checkpoint-times.md) as UTF-8 bytes,
or the short refusal. The [offline check](test-agreement-report.ts)
compares the bytes to native Lean, including a renewed witness signature.
The worker rejects an inconsistent root or duplicate signer index.

### Apply an external time window and check signed deliveries

Call `verifyReview(mode, definitionPin, electionCode, policy, left, right)`
on the direct instance or worker. Use the [SVR1 contract](../docs/spec/review-policy.md).
Obtain all trust inputs independently. The [offline tests](test-review.ts)
compare both APIs with native Lean and check that overwriting the caller's
buffers after submission leaves the answer intact. The browser verifier
neither obtains the packets nor generates or retires the challenges.
A matching report can have `satisfied: false`. Preserve that distinction
when displaying or exporting it.

### Test a signed tally on a phone

Run `make wasm-tally-device` to build `build/device/tally-4.html`.
Set `TALLY_BALLOTS=16` or any whole number from 1 to 64 to change the
file name and election size. Copy just that file to a test device and
open it in a browser that runs local HTML with workers. Use **Run test**
with the page in the foreground. The optional second check compares two
copies of the same synthetic record. It measures the cost of replaying
both records and makes no claim about independent sources.

The [page generator](tally-device.ts) embeds the public module, a signed
test packet and the native outputs. It accepts no personal data. Each
trial creates a fresh worker. Record the module hash, browser, device
model, OS, ballot count and several timing samples. The page flags steps
over the usual 30 seconds and allows ten minutes per step. Cancel during
each operation and confirm a retry works. Collect peak process memory
separately with device tools. The page does not upload or persist results.

Run `make wasm-tally-device-test` for [offline checks](test-tally-device.ts)
in Chromium and WebKit at a 320-pixel viewport. They exercise cancellation,
retry, timeouts and unavailable workers. Physical measurements are still
needed.

### Profile the signed recount locally

Run `python3 wasm/build.py --fetch --profile-tally` with the pinned Node
version. The build preserves function names in a temporary Wasm module,
runs [one public fixture](profile-tally.ts) twice in local V8 and discards
the module. Both replies must match the native CLI byte for byte.
Only the second call is sampled. The report counts a function at most
once per sampled stack, including time in its callees. Percentages
overlap. No remote debugging listener, saved trace, voter input or
production counter is involved. Compare the result with actual browser
timings before choosing an optimization.

For [larger signed samples](../docs/shared-core.md#format-2-integer-recount),
build the CLI and browser module first. Supply up to eight sizes from 1 to
64. Both tools generate the records locally and remove them on exit.

```sh
make build
python3 wasm/build.py --fetch --format2
SV_ENGINE=chromium node wasm/benchmark-tally.ts 4 16 64
SV_ENGINE=webkit node wasm/benchmark-tally.ts 4 16 64
python3 wasm/build.py --fetch --profile-tally --tally-ballots 4 --tally-ballots 16 --tally-ballots 64
```

The [benchmark](benchmark-tally.ts) runs offline with a fresh worker per size.
It checks byte equality with native Lean, records initialization separately,
and flags times above 30 seconds. The benchmark allows ten minutes per step.
To compare two trusted local builds with the same exports, save the old
module outside the build directory, rebuild and run
`SV_ENGINE=webkit node wasm/benchmark-tally.ts --compare /tmp/baseline.wasm 4 16`.
Each size uses one packet and four fresh workers in baseline, current,
current, baseline order. The report includes both module and packet hashes.
To inspect a generated packet, run `node tests/generate-views.ts --scale 16 NEW_DIRECTORY`.
Remove that directory when finished.

## Check the format 2 encoding in browsers

With Node 24, the build prerequisites above and `CHROMIUM` set to a Chromium-family executable, run

```sh
lake build safevote safevote-diagnostics
make node_modules/.safevote-stamp browser-engines
python3 wasm/build.py --test-cbor
python3 wasm/build.py --format2
SV_ENGINE=chromium node wasm/test-format2.ts
SV_ENGINE=webkit node wasm/test-format2.ts
```

Add `--fetch` on the first build if the pinned inputs are missing. The [disposable adapter](BrowserCbor.lean) calls the same Lean functions as `safevote-diagnostics cbor lines` and `safevote-diagnostics log`. The [harness](test-cbor.ts) sends only requests to offline Chromium and WebKit pages. Any page request fails the test.

- For the [encoding vectors](../examples/sv2/encoding/vectors.txt), both browsers and native Lean must give the recorded answer exactly, including consumed lengths and refusal codes.
- For the [witnessed-log vectors](../tests/log/vectors.json), native Lean must give the recorded JSON value for every request, including invalid inputs. Each browser must then match the native reply byte for byte. This covers tree proofs, signed checkpoints, witness policies, receipts, tiles and bundles.

The [receipt test](test-receipt.ts) runs the same [signed lock fixture](../tests/fixtures/lock.txt) as native Lean. It also rejects a signed tree containing an opaque leaf that passes the generic inclusion check but fails the log-entry codec.

The [checkpoint test](test-checkpoint.ts) signs synthetic notes in Node and sends only public inputs to the page. It compares both client paths with native Lean on valid quorums, changes to either signature component, missing witnesses, malformed notes and invalid policies. The same test then loads the [public recording fixture](../tests/fixtures/lock.txt)
also checked by native Lean. Using the two verified roots, it checks the
append-only proof and ballot inclusion, including a refusal at the wrong
position. The reported elapsed times are diagnostic samples.

The [binary client test](test-format2.ts) checks the direct and worker clients in the same offline engines. Only local Blob worker scripts may load. [Lifecycle tests](test-format2-worker.ts) exercise cancellation, timeouts, stale replies and termination. It compares the encoding vectors, additional log-entry checks and all inclusion and consistency decisions with native Lean. It also checks unsupported operations, out-of-range arguments and a module with the wrong ABI.

The temporary module exposes just the two test readers and their runtime support. It is deleted after the test and leaves the Format 2 voter modules and the legacy `build/wasm/safevote.wasm` untouched.

## Profile the core locally

For the Format 1 reference module, run `make wasm-profile` with Node 24 and the [build prerequisites](#build). This creates a temporary instrumented module, checks the fixed public example against native Lean in fresh Node WASI workers and deletes the module. It leaves the regular reactor untouched. Only this build links [the probes](profile.c). The browser test rejects their import and the browser worker cannot satisfy it. There is no runtime switch, telemetry or voter input.

[The harness](profile.ts) prints one JSON row each for sealing, checking, challenging and recounting. Times are milliseconds. The portable build counts standalone modular powers, joint products, subgroup checks, four-way selection checks and election-key tables separately.

| Fixture | Powers | Joint products | Subgroup checks outside the comb | Comb checks | Key tables |
| --- | ---: | ---: | ---: | ---: | ---: |
| Seal | 64 | 6 | 6 | 0 | 0 |
| Check body | 5 | 10 | 6 | 7 | 1 |
| Challenge | 19 | 10 | 6 | 7 | 1 |
| Recount | 51 | 46 | 20 | 21 | 3 |

One comb check replaces four joint products and two subgroup checks. The table count detects accidental recomputation per contest or selection. The `initPowCalls` probe requires zero powers at startup. The generator and inverse tables initialize on first use. GMP and the all-power HACL* comparison use standalone powers throughout. The regular HACL* experiment uses the portable public checks. `arithmeticMs` includes `combMs` and `keyTableMs`. The former includes the full selection decision, including its hash, with separately timed nested powers subtracted to avoid double counting. These probes see calls across object files. Recheck the instrumentation if moving or inlining those functions. `trustMs` measures election validation in the first three operations. Its `trustPowMs` is already counted in both totals. The stream takes another path, so its trust fields are null. `launchMs` ends at worker startup, `compileMs` includes WASI setup and `initMs` includes instantiation and Lean initialization. `wallMs` also includes worker script loading, copies and result checks. Linear memory at exit excludes host memory. Probe overhead and scheduling affect every timing.

For the portable backend, `limbs` times the Lean runtime’s multi-precision multiplication and division calls from `mpz.cpp` across the whole operation. Inner products used by long division count only as division. For the fixed portable recount, the harness requires more than five times as many products as divisions to catch a lost reciprocal reduction or repeated full-width bit extraction. These times overlap the power and trust timings. **Do not add them together.** The probes pass only start and stop codes, and never operands, widths or addresses. The experimental GMP build bypasses those routines and reports `null`. The probes add two host calls per measured operation, so use uninstrumented modules for speed comparisons.

For a controlled [comparison between two uninstrumented modules](compare-recount.md), measure thread CPU and elapsed time in alternating pairs. For end-to-end browser timings use [the synthetic ballot benchmark](benchmark-seal.md) or [the streamed recount benchmark](benchmark-recount.md). The latter measures startup, chunk acknowledgements, peak linear memory and cancellation on an offline test page. For a local GMP tree prepared below, `python3 wasm/build.py --benchmark-gmp "$GMP" --profile` runs just the Node profile. After `make build browser-install browser-engines`, use `--benchmark-contests 16` in place of `--profile` to run a paired ballot in each browser.

## Test the fixed-base sealer

This experiment changes the Format 1 reference sealer. The Format 2 draft worker uses its own Lean entry point.

After the [build prerequisites](#build) and `make build browser-install browser-engines`, run these independently from the repository root.

```sh
python3 wasm/build.py --fetch --benchmark-fixed
python3 wasm/build.py --fetch --benchmark-fixed --profile
python3 wasm/build.py --fetch --benchmark-fixed --benchmark-contests 16 --benchmark-contests 2 --benchmark-trials 4
```

The first command runs browser parity tests. The second profiles public synthetic fixtures in Node. The third compares ballot bytes with native Lean and times sealing plus independent verification in both browsers. Each command discards its module. All three leave the regular reactor untouched. The [alternative adapter](experiments/BrowserSeal.lean) changes only preparation. Use synthetic data only. The implementation uses variable-time arithmetic.

For an [offline phone comparison](benchmark-seal.md#try-the-experimental-fixed-base-build-on-a-device) run `make wasm-fixed-device`. It retains two standalone HTML tests under `build/device/` and discards the loose Wasm file. No experimental pages enter the voter site.

Use `--benchmark-trials N` with `--benchmark-contests` for 1 to 20 trials per size and engine. Add `--compare-portable` to alternate the selected and portable Wasm builds on fresh pages with identical synthetic inputs. Run `--profile` separately.

The fixed profile adds `fixedMulMs` to `arithmeticMs`. It times the modular products during table construction and use. Digit selection and allocation outside the products remain in `otherCoreMs`. On the two-contest fixture, `fixedMulCalls` must be 7,552. Building two tables takes 768 products. Seven selections use seven powers each and two contests use two more each, all at 128 products per power. A different count can indicate a table rebuilt inside a loop or a missing compiler substitution. The other operations and backends must report zero.

### Compare the public check

The portable Format 1 reference build selects the [four-way public response scan](../SafeVote/Box/Comb.lean) through [Lean's compiler equality](../SafeVote/Box/Verifier.lean). The old experimental `--comb` flag and generated C redirection are gone. Run `make wasm-profile` to check operation counts and `make wasm-test` for browser parity. Use the [alternating recount comparison](compare-recount.md) with two trusted modules to measure changes. Public table indices depend on proof responses. Never use this path with secret scalars.

## Test the HACL* power operation

For the Format 1 reference module, `make wasm-hacl` fetches and checks the archive automatically. The builder probes conversion, bounds and allocation failures before emitting `build/wasm-hacl/safevote.wasm`. The additional commands here build temporary modules for profiling and comparison only. Use synthetic records.

Run `make wasm-test wasm` first, then point `HACL` at an external copy of
[the pinned source archive](https://codeload.github.com/hacl-star/hacl-star/tar.gz/f557259007db9933442dde10aa995c1b00bd3446).
The builder checks SHA-256
`194ea0fe7e79b2a3f385712f9e47258a4a138a3633358a689ce0a52937efd4f4`
before extracting any files. Each command builds a fresh module.

```sh
python3 wasm/build.py --benchmark-hacl "$HACL"
python3 wasm/build.py --benchmark-hacl "$HACL" --profile
python3 wasm/build.py --benchmark-hacl "$HACL" --benchmark-contests 16 --benchmark-contests 5
```

Add `--hacl-public` to any of those commands to measure the alternative
that also sends public subgroup checks and both factors of each public
product through the adapter. The profiler verifies the exact dispatch
counts for both alternatives.

The first compares all 128 base word positions, eight exponent word positions
and eight arithmetic boundary cases with Lean. It checks that an oversized
base or exponent traps, then runs the two offline browser suites. The second counts
calls on fixed synthetic inputs. The third times sealing and proof checking
without instrumentation. See [measurements and limitations](../docs/shared-core.md#fixed-width-powers).

### Compare HACL* with the portable and native builds

Use the same pinned archive and prerequisites as above. These commands
run only synthetic fixtures. The two Format 2 commands pass an isolated
module to the existing Chromium and WebKit tests over standard input.
They never replace the modules used by the voter or practice page.

```sh
python3 wasm/build.py --benchmark-hacl "$HACL" --benchmark-contests 2 --benchmark-trials 4 --compare-portable
python3 wasm/build.py --benchmark-hacl-draft "$HACL"
python3 wasm/build.py --benchmark-hacl-format2 "$HACL"
python3 -B wasm/test-native-hacl.py "$HACL" --bits 32 --trials 4
python3 -B wasm/test-native-hacl.py "$HACL" --bits 64 --trials 4
```

`--compare-portable` adds the portable control from `make wasm` to a desktop sealing benchmark.
Each pair alternates which backend goes first. Check the two module
digests and the ballot digest when comparing runs. Each run seals a
fresh synthetic ballot and verifies it against native bytes.

The [native test](test-native-hacl.py) compiles the generated Lean
`Profile.Crypto` module in a temporary directory. Only this copy
redirects group powers. It compares complete fixture programs, including
startup, validation and refusal tests. Every run must report nonzero
HACL* calls and agree with ordinary Lean on stdout and exit status.
The normal client libraries remain unchanged. Run on an idle host for
performance decisions. The [review](../docs/shared-core.md#hacl-context-and-buffer-review)
describes the separate allocation tests and limits of the timing claims.

## Repeat the arithmetic experiment

The [comparison](../docs/shared-core.md#what-limits-speed) changed the Lean runtime's integer backend while keeping the protocol and the tests fixed. This experiment is local and optional. It requires the two browsers above, a host C compiler, GNU Make and a separately obtained [GNU MP 6.3.0 source archive](https://ftp.gnu.org/gnu/gmp/gmp-6.3.0.tar.xz) with SHA-256 `a3c2b80201b89e68616f4ad30bc66aee4927c3ce50e33929ca819d5c43538898`. Check the archive before extracting. The script trusts the local header and static library. Review upstream terms before distributing anything linked with them.

First run `make wasm-test` for the portable Format 1 baseline. From the project root set `GMP` to an absolute path to a fresh, extracted source tree outside the repository. Then run

```sh
sdk="${WASI_SDK_PATH:-$PWD/build/wasm-deps/wasi-sdk}/bin"
(
  cd "${GMP:?set GMP to the extracted source tree}" || exit 1
  CC="$sdk/clang" AR="$sdk/ar" NM="$sdk/nm" RANLIB="$sdk/ranlib" \
    CFLAGS="-O3 -DNDEBUG -D_WASI_EMULATED_SIGNAL" LDFLAGS="-lwasi-emulated-signal" \
    ./configure --host=wasm32-unknown-wasi --disable-assembly --disable-shared --enable-static --disable-fft &&
    make -j4
) && python3 wasm/build.py --benchmark-gmp "$GMP"
```

For the faster comparison use a second fresh source tree with 32-bit limbs and zero nail bits. In that tree create `flags.h` with the following contents. The hook lets the compiler emit one widening product using Wasm integer multiplication.

```c
#if defined(__wasm32__)
#define UDWtype unsigned long long
#define __umulsidi3(u,v) ((unsigned long long)(unsigned int)(u)*(unsigned int)(v))
#endif
```

Point `GMP` at this second directory and repeat the commands with `-include $PWD/flags.h` appended inside the double quotes of `CFLAGS`. Check the generated `gmp.h` for `GMP_LIMB_BITS 32` and `GMP_NAIL_BITS 0` before using this configuration.

The build links the test module in a temporary directory, runs the same native comparisons and timings in both engines and discards the module. It leaves the website and regular Wasm file untouched. Repeat on an idle machine to estimate variance. Neither backend establishes constant-time behavior.

## Calling the module

This section describes the Format 1 reference module `safevote.wasm` and its JSON and streaming interface. For Format 2 use the [public verifier](#use-the-experimental-format-2-verifier) or [private draft](#private-format-2-review).

The [reference client](client.ts) accepts an optional byte budget for one public record. Existing callers can omit the sixth argument.

```ts
const reply = await recount(wasm, pin, publicBytes, receipt, signal, maxRecordBytes)
```

`maxRecordBytes` must be a nonnegative safe integer. It counts raw public bytes, including every LF. The optional private receipt has its own 1 MiB line cap. A record exactly at the budget still needs EOF and must pass every Lean check. The client rejects an invalid budget with `invalid-record-budget`. It rejects a known oversized array before worker startup, or an oversized source chunk before copying any part of it, with `record-budget-exceeded`. Neither failure supplies a verdict.

A byte budget cannot bound the time spent waiting for the next chunk, empty chunks or proof checking. Pass an `AbortSignal` to the client and to the source of any network reads. Cancellation terminates the worker and requests iterator cleanup without waiting for pending reads or cleanup promises. A source that ignores cancellation may keep doing work. Bound the source’s own allocations and choose a deadline appropriate to the device.

Use a worker with its own instance. Provide the WASI Preview 1 imports required by the pinned runtime, including a cryptographic `random_get`. Fail closed on an unsupported operation and retire a worker that traps. The host owns the worker lifetime and deadline. The runtime stubs have no heartbeat or native stack monitor.

1. Call `_initialize()` once, then require `start() == 1`.
2. Allocate inputs using `malloc`. Copy each byte buffer into linear memory. Refresh the JavaScript memory view after any call that could grow memory.
3. Follow the sequence below. For each nonzero result pointer, copy the borrowed NUL-terminated UTF-8 JSON response before calling another operation. Parse its `ok` field and handle refusals.
4. Free the input buffers once with `free`. The module manages the output pointer. Clear sensitive host buffers and discard the sealing worker after use. Lean can make internal copies, so clearing the input alone cannot establish memory erasure.

| Export | Input and result |
| --- | --- |
| `stream_start(pin, ticket)` | Start a recount, discarding any unfinished one. Pass the independently obtained, NUL-terminated lowercase hexadecimal election pin. Set `ticket` to 1 for a receipt check or 0 otherwise. Return zero on success or a refusal pointer. |
| `stream_feed(raw, length)` | Supply up to 65,536 bytes per call. An empty chunk is allowed. If checking a receipt, send its canonical private line with one LF first. Then send the exact public NDJSON, including its final LF. Lines may span chunks. Return zero on success or a refusal pointer. |
| `stream_finish()` | Signal EOF and return the [recount response](../docs/box-wire.md) or refusal pointer. |
| `check_body(raw, length)` | Pass `["safevote-1","box-check-body",[pin,config],unsignedBody]` as canonical UTF-8 JSON. Lean rechecks the configuration, contest bindings and proofs and returns the ordered ciphertexts. Never include marks or opening nonces. |
| `challenge(raw, length)` | Pass `["safevote-1","box-challenge",[pin,config],[unsignedBody,marks,openings]]` locally. Marks are decimal strings. Each contest has one 32-byte lowercase hex nonce per selection, including the blank. Success returns the operation name and election pin. Discard the draft and its openings after a challenge. |
| `seal(raw, length)` | Supply a private canonical JSON request as specified by [the sealer](../SafeVote/Box/Seal.lean). The host provides independent fresh randomness. Return the unsigned public ballot or an error. Keep the request on the local device. |

A refusal or finish ends the stream. Calling feed or finish without an active stream traps. Only a successful finish verifies the record. The [adapter](BrowserRecount.lean) keeps the [CLI reader](../SafeVote/Box/Stream.lean) between calls. It retains the current partial line (up to 1 MiB) and verification state. The host can reuse a single input buffer and read the record incrementally. The module has a 256 MiB linear memory ceiling including its 8 MiB stack. Exhaustion can trap, so the host must treat an interrupted check as inconclusive.

The [sealing adapter](BrowserSeal.lean) executes deterministic Lean code with variable-time integer operations. This is research software for synthetic elections.

## Pinned inputs and attribution

- [Lean 4.36.0](https://github.com/leanprover/lean4/tree/611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9) at `611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9` supplies the compiler, stage0 standard library C and runtime sources. Apache-2.0. The build copies its [license](https://github.com/leanprover/lean4/blob/611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9/LICENSE) and bundled notices.
- [Lean VIR](https://github.com/leanprover/lean-vir/tree/64497b98aaa39378bc581f2f1e87c4412e2d4154/wasm/upstream_shim/runtime) at `64497b98aaa39378bc581f2f1e87c4412e2d4154` supplies only `once.cpp` and `io_stubs.cpp`. Copyright 2026 Lean FRO LLC, Apache-2.0. The build retains its license and [NOTICE](https://github.com/leanprover/lean-vir/blob/64497b98aaa39378bc581f2f1e87c4412e2d4154/NOTICE). Compiler defines redirect the native once functions and a duplicate stderr symbol.
- [WASI SDK 33.0](https://github.com/WebAssembly/wasi-sdk/releases/tag/wasi-sdk-33) at `c10c0507deb3e5aad506f1f9f32084e49a21834b` provides Clang and the WASI sysroot. [SDK license](https://github.com/WebAssembly/wasi-sdk/blob/c10c0507deb3e5aad506f1f9f32084e49a21834b/LICENSE) and [LLVM 22.1.0 license](https://github.com/llvm/llvm-project/blob/4434dabb69916856b824f68a64b029c67175e532/llvm/LICENSE.TXT) are Apache-2.0 with LLVM exceptions. [wasi-libc](https://github.com/WebAssembly/wasi-libc/blob/161b3195fc2558d2b1ba3eb9ffae3b2b47407623/LICENSE) lists Apache-2.0 with LLVM exceptions, Apache-2.0, MIT and component-specific notices. Review and retain the applicable libc notices alongside the copied licenses for distribution.
- [lean4-hash](../third_party/README.md#sha-256-used-by-the-executable) at `ab7eda433f0390fde7aa240189761540c9744c79` is vendored under MIT. The build copies its license and [SafeVote's MIT license](../LICENSE).
