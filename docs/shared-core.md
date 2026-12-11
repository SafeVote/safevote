# One Lean core for casting and checking

The voter should run the definitions we prove things about. Implement each protocol rule once in Lean. Compile it for the device and exchange bounded bytes with the host. This applies to **sealing a ballot as well as recounting**, including the encodings, hashes, proofs, signature checks and log checks those operations use.

| Host | Execution path | Responsibility |
| --- | --- | --- |
| Browser | Lean-generated C compiled to WebAssembly in a dedicated worker | Provide fresh randomness, keep choices and seeds private, request a signature over the reviewed ballot header, move bytes and show progress. Terminate the worker on cancellation or error. |
| Swift, Kotlin via JNI, Rust, Python | [Native C ABI](clients.md) by default | Manage buffers and threads. Test on each target OS and architecture. Use the same Wasm module where isolation or packaging makes it preferable. |
| Node TypeScript | Local Lean executable for bounded Format 2 checks, isolated Wasm worker for terminal ballot preparation | Pass the expected mode, independent definition and election pins and original record. The service can transport evidence but cannot supply the voter's verdict. |

The [binary format 2 client](../wasm/README.md#use-the-experimental-format-2-verifier) accepts raw bytes and invokes Lean for CBOR and log-entry validation, inclusion, consistency, signed checkpoints, recorded-entry receipts, a [bounded recorded-ballot replay](../wasm/README.md#recorded-ballot-evidence), [two-view comparison](../wasm/README.md#compare-two-witnessed-recordings), the [signed integer recount](../wasm/README.md#recount-a-signed-integer-election) and [agreement between completed records](../wasm/README.md#compare-two-completed-elections). The native clients and browser call the same Lean checks. The separate module contains no vector command parser. Both engines matched native Lean on 483 encoding and entry cases and 206 proof decisions. The caller authenticates the module and checkpoint policy. Use the root returned by a successful checkpoint verification. Keep the client in a disposable worker until memory and cancellation budgets are established.

The [Format 2 private draft](assurance.md#preparing-against-a-witnessed-prefix)
runs in the [native test adapter](clients.md#private-format-2-test-sessions)
and in [isolated Wasm workers](../wasm/README.md#private-format-2-review)
in browsers and the Node voter terminal. Keep the public evidence module
free of seeds, marks and signing keys. The [one-shot session](assurance.md#one-shot-review-session) holds the
draft across review. Completion takes the token, a freshly checked
public prefix and the platform signature. The host
must never rebuild the signed statement from display fields. Retire the
draft if the authenticated prefix changes. After completion persist only
the exact submission needed for a retry under the existing privacy rules.

The [shared draft bridge](../wasm/draft-worker.ts) transfers private input
copies and leaves the caller’s buffers intact. The worker clears its visible
linear memory when the one-shot session ends normally or it handles a fault.
[Cleanup tests](../wasm/README.md#private-draft-cleanup) inspect that memory
and check ownership across cancellation. Forced termination can interrupt
cleanup. Callers and signing platforms remain responsible for their own copies.

The running format has one Lean ballot and recount implementation. No host can select an alternative ballot or recount algorithm. Keep independent specification vectors and expected results. Native and Wasm parity tests cover adapters, compilation and arithmetic differences. A shared protocol error can pass both.

## Receipt and observer decisions

The [browser](measurements/shared-browser-8a158337.md) and [native and hosted](measurements/shared-native-8a158337.md) inventories captured the starting point at `8a158337`. By `35517529` each decision in [SHARED-11](open-work.md#shared-11) ran in Lean.

| Question | Lean decision | Acceptance and refusal checks |
| --- | --- | --- |
| May the voter save a receipt? | [Pending.confirms](../SafeVote/Format2/Pending.lean) checks the exact signed ballot, position and revision. An immediate cast must end at that entry. A retry can find it in a longer history. | [Shared cases](../tests/pending-fixture.ts) cover 35 single histories and 9 pairs across the five client bindings. [Browser tests](../wasm/test-pending.ts) exercise both direct and worker calls. |
| Where is this ballot and did it count? | [Receipt.locate](../SafeVote/Format2/Receipt.lean) checks the tracker and revision against a verified record. [Admission](../SafeVote/Format2/AdmissionReceipt.lean) establishes presence before close. An ordinary tally reports the outcome and an [amended tally](../SafeVote/Format2/AmendedReceipt.lean) also lists surviving contest parts. | [31 outcomes, 14 signed replays and amended cases](../tests/format2-receipt-cases.ts), [two witnessed sources](../tests/test_receipt_sources.ts) and [the voter journey](../tests/test_dev.ts). |
| Can the observer continue under this approval? | [ObserverContinuity](../SafeVote/Format2/ObserverContinuity.lean) checks the next approval, rotation and observer and source labels. | [Browser checks](../wasm/test-observer.ts) matched native results in Chromium and WebKit, directly and in workers, on 43 authentication, 31 recency, 25 approval, 11 continuity and 5 receipt cases. |
| What exactly did the observer or office sign? | Lean prepares and checks [history bundles and trust codes](../SafeVote/Format2/ObserverHistoryCommand.lean) and [office approvals](../SafeVote/Format2/ObserverApprovalCommand.lean). The host handles private keys, local signer policy and durable storage. | [Signed histories and substitutions](../tests/test_observer_history.ts), [office approvals and competing successors](../tests/test_observer_authorization.ts) and [stale browser sessions](../tests/test_hosted_voter_session.ts). |

The [holder session](../tests/test_holder_session.ts) checks the source and revision requested on each receipt path. The [platform recovery test](../tests/test_platform_device.ts) opens a saved submission without unlocking the signing key. The Wasm verifier must authorize a receipt from the witnessed history and return the original position, revision and checkpoint. The holder then recovers the original tracker without another signing prompt.

The voter keeps the tracker on their device. [Public client checks](../wasm/test-recorded.ts) compare it locally with the tracker Lean authenticated. The [log tests](../tests/test_tiled_log.ts) cover Lean’s empty root. The [shuffle tests](../tests/test_shuffle.ts) accepted honest shuffles and refused 531 deviations, including changed rows and proofs. [Refusal order](../tests/fuzz/README.md) is a separate check when more than one rule fails.

## One protocol, different arithmetic backends

**Decision, 10 December 2026.** Implement the voting rules once in Lean.
For a given election the same inputs, including the same test randomness,
must give identical ballot bytes, transcripts, tallies and refusals on
every host. The choice of library for computing a power can vary without
changing the election format. No voter, election definition or server
message chooses that library.

| Operation | Current Lean build | Direction and evidence required |
| --- | --- | --- |
| Native public verification | Lean uses GMP on the tested Mac. | Keep it where available. Check the actual linked library and repeat the tests on each mobile target. |
| Browser public verification | 32-bit HACL* for group powers in the public verifier. | Measure signed records at realistic sizes, cancellation and peak memory. |
| Browser sealing | 32-bit HACL* for group powers in the private draft worker. | Compare against native ballot bytes. Review the complete secret path and measure on phones before real use. |
| Native sealing | `make native` uses Lean and GMP on the tested hosts. The [optional desktop build](#try-the-private-arithmetic-in-the-desktop-library) uses 64-bit HACL* for two private operations. | Use synthetic inputs only. Public verification speed does not qualify GMP for private exponents. |

### Why speed changes by platform

For a large modular power, [Lean's runtime](https://github.com/leanprover/lean4/blob/611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9/src/runtime/object.cpp#L1629-L1642)
calls `mpz::powm`. The Mac executable calls
[GMP's `mpz_powm`](https://github.com/leanprover/lean4/blob/611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9/src/runtime/mpz.cpp#L216-L222).
The [portable Wasm comparison build](../wasm/build.py) compiles without
`LEAN_USE_GMP`. Its [portable loop](https://github.com/leanprover/lean4/blob/611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9/src/runtime/mpz.cpp#L841-L858)
repeatedly multiplies and takes remainders. Profiling found long division
expensive. HACL* precomputes values for the fixed public modulus and
reuses them across powers. On the Mac it competes with an already fast
GMP implementation and pays for conversions between Lean integers and
fixed-width arrays. The measurements below do not isolate each cost.

### What may vary

Keep the primitive contract explicit. Lean checks inputs and owns the
election decision. Use the [upstream arithmetic contract](crypto-reuse.md#4096-bit-modular-powers)
only within its domain. Pin the source, verify the build and select the
backend at build time. Use shared fixtures for native, Wasm and the Lean
reference, including invalid cases. A failed private operation must stop
without retrying on a less protected implementation. Reserve the public verification
tables for values that are already public.

[Paired measurements](#paired-backend-measurements) guide the choice.
The [adapter review](#hacl-context-and-buffer-review) separates F*
assumptions, Lean proofs and checks on the compiled code. Both installed browser modules use the 32-bit HACL* power operation.
The [comparison tests](../wasm/README.md#test-the-hacl-power-operation) build temporary portable Lean modules.
The browser never switches to a portable module after a failure.

## Browser rollout

`make dev` builds the format 2 rehearsal independently. The [builder](../scripts/build-dev.ts) checks the dependency graphs for the service, page and workers. The browser receives the private and public Lean modules inside one integrity-checked script. The [journey](../scripts/dev/journey.ts) saves the initial pins, retries the exact signed return and matches both trackers against [Lean’s final report](spec/tally-wire.md#check-which-ballots-counted). Each [test voter signer](../remote/format2/device-child.ts) generates its key in a separate local process. The host still controls the exercise. Test guardian secrets are public.

`make web` builds only the Format 2 rehearsal, receipt checker, voter site and organizer dashboard. The [developer guide](development.md#pick-a-starting-point) lists each output directory. The [release manifest](reproducible-builds.md) uses `make web`.

The [browser file reader](../ui/format2-voter/assignment.ts) checks the exact assignment bytes against a separately supplied SHA-256 code. The [voter session](../ui/format2-voter/session.ts) then uses Lean to check the assignment against the witnessed history before showing the ballot. The [browser host](../ui/format2-voter/app.tsx) hands the voter a request for a separate signing device. Once the signature has been checked, the session saves an [encrypted copy](../ui/format2-voter/retry.ts) of the exact signed submission before sending it. A retry reuses those bytes.

The running service uses Lean for the Format 2 codec, log and election rules. The [independent TypeScript test oracles](../tests/reference/README.md) supply vectors and expected results for differential checks. They are excluded from the deployed clients.

### Checking a saved receipt

The [offline checker](../ui/receipt/README.md) replays a signed Format 2 record in a disposable worker. Supply the definition pin and election code independently. The [session](../ui/receipt/session.ts) asks [Lean](../SafeVote/Format2/Receipt.lean) for the outcome of the saved tracker and revision. The same selector works for [admissions and amended records](clients.md#look-up-one-saved-receipt-locally). A missing tracker and a recorded ballot that did not count are separate outcomes.

Run `make receipt-test` for [session checks](../ui/receipt/test-session.ts) and [browser checks](../ui/receipt/test-browser.ts) in Chromium and WebKit.

## What crosses the boundary

- **Recount.** Supply the independently obtained definition pin and election code with the original signed Format 2 record. Lean verifies the history, close and tally. For a [saved receipt](#checking-a-saved-receipt), pass the separate tracker and revision into the local verifier with the record. Reject malformed replies, worker failures and exhausted budgets without displaying a server total as verified.
- **Seal.** Supply the [private draft](clients.md#private-format-2-test-sessions) with a fresh 32-byte seed from the platform, the witnessed history, credential and choices. Lean validates the context and choices, derives the randomness, and prepares and checks the encrypted ballot. Keep the seed and marks out of requests to the service, persistent UI state and logs.
- **Authorize.** The platform signs the exact input returned with the tracker under the ballot-header context. A tracker alone cannot authorize the ballot. Complete the one-shot draft with the signature and a fresh copy of the witnessed history. After uncertain delivery, retry with the same signed submission.

## Why compile ahead of time

The [Lean FFI](https://lean-lang.org/doc/reference/latest/Run-Time-Code/Foreign-Function-Interface/) exposes generated C functions with explicit ownership. Pin the compiler, matching runtime, standard library and target SDK together. The [upstream Emscripten configuration](https://github.com/leanprover/lean4/blob/v4.36.0/src/CMakeLists.txt) uses threads. [Emscripten's browser requirements](https://emscripten.org/docs/porting/pthreads.html) include cross-origin isolation for shared memory. SafeVote must also work from a local file. A single-threaded WASI reactor in a worker avoids shared memory and a server requirement. Restrict imports and expose only the operations the page needs.

## Measured browser prototype

Run [the browser checks](../wasm/README.md#try-it) with `make wasm-test` to exercise private Format 2 drafts and public verification. The suite also compares native Lean and Wasm on 300 signed tally cases in Node, including altered records. Use `make fuzz` for a longer comparison and `make wasm-profile` to [measure a signed recount](../wasm/README.md#profile-the-signed-recount-locally).

Run `make wasm-draft-device-test` and `make wasm-tally-device-test` to check the standalone [ballot](../wasm/README.md#time-a-private-test-ballot-on-a-phone) and [tally](../wasm/README.md#test-a-signed-tally-on-a-phone) pages in desktop browsers. Measure them on the intended devices before drawing conclusions about phone performance.

The separate [Format 2 worker](../wasm/README.md#use-the-experimental-format-2-verifier) checks public records. [Interrupted submission checks](../wasm/README.md#check-an-interrupted-submission) also take a private saved packet. It keeps one Lean instance per session and accepts one request at a time. Aborting, timing out or receiving a malformed reply ends the session. In both Chromium and WebKit the direct and worker clients matched native Lean on 483 encoding and log-entry checks and 206 Merkle decisions. The same paths agree on 11 checkpoint cases with real composite signatures and check the signed two-entry and three-entry views of the [native lock fixture](../tests/fixtures/lock.txt). The host supplies trusted worker and module bytes and an independently authenticated origin, intake key, witness list and threshold. The [13 receipt cases](../wasm/test-receipt.ts) exercise the signed entry at index two, substitutions and an authenticated leaf that fails entry decoding. Lean checks the canonical entry, path, position, note and quorum together. This establishes inclusion at that checkpoint. Freshness, consistency, ballot verification and counting remain separate.

### Format 2 private review on desktop

On 10 December 2026 the [offline device page](../wasm/README.md#time-a-private-test-ballot-on-a-phone)
ran three complete trials per engine with portable Lean on an Apple M5 Max with macOS 27.2.1.
These were desktop browsers with a 390 CSS pixel viewport. Other tests were
running. The public fixture has one contest, two options, a replaced key
and an existing signature. Each trial uses two fresh workers and checks
the displayed ballot, tracker, signing bytes and completed candidate.
Times are medians in milliseconds with the minimum and maximum in parentheses.

| Phase | Chromium 158 | WebKit 27.2 |
| --- | ---: | ---: |
| Display | 1,555 (1,526–1,689) | 1,476 (1,472–1,479) |
| Prepare and self-check | 2,519 (2,505–2,598) | 2,313 (2,311–2,344) |
| Finish | 1,749 (1,748–2,106) | 1,751 (1,747–1,763) |
| End to end | 6,034 (5,781–6,180) | 5,542 (5,532–5,584) |

The end-to-end timer runs from the display request through comparison of
the completed candidate. Each trial has its own total. Browser paint,
human review, platform signing and network latency are outside these
measurements. They cannot establish phone latency, peak memory or
constant-time behavior. Repeat on physical devices with **Run 3 tests**
and retain the module hash and all four ranges alongside the device details.

The private module at `e0fe1de` was 3,923,654 bytes, 596,567 bytes with
`gzip -9n`. Its SHA-256 was
`801b32bc711e2dcb97096a8be42f306a973557673f16d2541f1af3d96a43e007`.

### Format 2 integer recount

The native executable, C ABI and both browser adapters call
[TallyReport.check](../SafeVote/Format2/TallyReport.lean) with the same
[public packet](spec/tally-wire.md). The test record is 249,333 bytes,
with three registrations, a credential replacement, two selected ballots,
two guardians and one sum contest. Each call rechecks the full history.

The browser timings and profiles in this section predate the HACL* default.
See the [paired measurements](#paired-backend-measurements) for a direct comparison.

On 10 December 2026 on an Apple M5 Max, three CLI runs including process
startup took 456, 452 and 457 ms. After module initialization one direct
call and one worker call took 5,162 and 5,142 ms in Chromium, 4,390 and
4,388 ms in WebKit. Both engines ran concurrently with other tests.
These are local observations. The worker keeps the page responsive.
The public module was 3,882,060 bytes, 585,683 bytes with gzip -9.
Run the [browser regression test](../wasm/README.md#check-the-format-2-encoding-in-browsers)
to repeat. See the larger synthetic runs below. Physical phone measurements remain open.

A [local V8 profile](../wasm/README.md#profile-the-signed-recount-locally)
on the same fixture at `d90908b` found modular exponentiation on 81.6%
of 3,350 sampled stacks, multi-precision division on 67.9%, ballot contest
proofs on 48.9%, and the final tally verifier on 23.9%. These are
overlapping samples. Admission and ceremony work happens before the
tally. The snapshot says nothing about private sealing.

The [portable range check](../SafeVote/Format2/PublicLimit.lean) now
reconstructs published proof responses using joint powers. Lean proves
`portable_eq` for arbitrary challenges and responses, including malformed
ones. It keeps the scalar and length guards ahead of reconstruction.
Ceremony and tally verification reuse the same joint products and the
[public subgroup check](#fixed-public-subgroup-checks). Native builds keep
the platform power routine. This optimization applies to public verification.
[Private proof generation](#private-draft-powers) has a separate path.

The updated public Wasm measured 3,892,349 bytes, 588,541 with gzip -9.
The two-voter worker check took 2,178 ms in Chromium and 2,168 ms in WebKit.
Each direct and worker output matched native Lean. The V8 profile after
the change took 2,309 ms with 1,535 samples. Large-integer multiplication
appeared on 56.0% of stacks, signature verification on 33.7% and public
range verification on 26.3%. These categories also overlap.

[Scaling runs](../wasm/README.md#profile-the-signed-recount-locally) use
one contest and one signed ballot per registration, alternating two choices.
Every worker returned the native report byte for byte.

| Voters | SVT1 bytes | Native CLI ms | Chromium worker ms | WebKit worker ms | Native peak RSS MiB |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 4 | 250,700 | 492 | 2,596 | 2,558 | 41.3 |
| 16 | 376,210 | 914 | 6,653 | 6,640 | 41.5 |
| 64 | 878,250 | 2,667 | 22,282 | 21,981 | 43.1 |

One desktop sample per size, with concurrent checks. Native includes startup.
Worker times exclude initialization (58–102 ms), generation and test transport.
The worker module SHA-256 was
`87ea5138514ab1233e8b883ce5789ca0183bf5e4a244b15bb61bed86384b86b6`.
RSS came from separate macOS `time -l` runs. In the separate 64-ballot V8
profile (14,862 samples), joint powers appeared on 57.8% of stacks and
signature verification on 8.0%. The 64-voter case reaches the registration
cap. It leaves little margin under the usual 30-second worker timeout,
even before testing revotes, additional contests or phones.

#### Reuse public subgroup calculations

The portable contest verifier retains four powers of each public
coordinate from the membership check. It builds a lookup table for the
current column, prepares the election key once per contest and derives
the aggregate powers by multiplication. The [branch verifier](../SafeVote/Format2/CombLimit.lean)
updates the second table with the inverse generator between branches.
Lean proves equality with the original verification function on all inputs.
Only published responses index these tables. Private preparation is unchanged.

On the same desktop, two pairs of [offline worker runs](../wasm/README.md#profile-the-signed-recount-locally)
per engine used the same signed bytes in baseline, updated, updated,
baseline order. The baseline was built from the agreement implementation
at `4b42c78`. Other tests ran concurrently. Each entry shows both samples
in milliseconds, excluding worker startup.

| Voters | Chromium baseline | Chromium updated | WebKit baseline | WebKit updated |
| ---: | ---: | ---: | ---: | ---: |
| 4 | 2,583 / 2,621 | 2,290 / 2,289 | 2,559 / 2,562 | 2,250 / 2,262 |
| 16 | 8,985 / 6,701 | 5,986 / 5,990 | 9,105 / 7,049 | 6,227 / 5,559 |
| 64 | 23,497 / 24,903 | 16,819 / 16,650 | 22,892 / 22,795 | 16,944 / 16,358 |

All 24 reports matched native Lean. The updated module measured
3,934,363 bytes (593,868 with gzip -9n). SHA-256 digests were
`6e7eb8954000e9e32fc8539534cc4bd39c1d6d324823ebed1ae0c11285248fe0`
and `4ce239b3e23cc206ce382410915eb47db86db0813fdbdf7b48cf5e214e307d16`
respectively. Use repeated device trials to set browser deadlines.

#### Reuse checks for admitted coordinates

The [admitted-part proof](assurance.md#encrypted-group-products) also
removes the second subgroup check on each selected ciphertext coordinate.
For 64 voters with two columns each that saves 256 subgroup powers.
An initial comparison of this change alone had substantial load variation.
It does not give a stable estimate of that change's speedup in isolation.

A separate 64-ballot trial compared the original agreement build with
both optimizations together using the same two orders as above. Both
workers matched native Lean on all four runs per engine. Times are ms.

| Browser | Original agreement build | Both changes |
| --- | ---: | ---: |
| Chromium | 22,313 / 22,691 | 13,677 / 13,709 |
| WebKit | 22,018 / 22,393 | 13,466 / 13,497 |

The final module SHA-256 was
`0b9721fc9593c39677a83c63042c472073243e11ed86871f35d3ed5bd2d70d34`.
These concurrent desktop runs quantify this particular synthetic record.
The ballot count alone cannot predict cost for a different election.

A [fresh profile](../wasm/README.md#profile-the-signed-recount-locally)
at `ccee216` with `--tally-ballots 64` matched native Lean. The sampled
run took 13,666 ms with 9,076 samples. Large-integer multiplication was
on 78.9% of stacks, the public comb scan on 44.2%, combined subgroup and
quarter-power calculation on 21.6%, and signature verification on 13.5%.
These are overlapping inclusive measurements. The portable contest
verifier accounted for 79.7%. Benchmark public multiplication and table
reuse first. Keep secret inputs off these indexed lookup paths.

### Format 2 rules history

The [rules and amended recording calls](clients.md#check-changes-to-election-rules)
use the same [Lean entry points](../SafeVote/Format2/DefinitionReport.lean)
in the CLI, native library and browser. TypeScript reads the entry and
amendment counts to check the reply shape. Lean derives the election state
and verifies the signatures and ballot parts. Run `make verify-definition clients`
and the [browser checks](../wasm/README.md#check-the-format-2-encoding-in-browsers).
The [test fixture](../tests/definition-fixture.ts) includes a properly
witnessed log with a stale ballot, which all paths must reject.

### Format 2 whole-roll admission

The [SVA1 clients](clients.md#audit-every-admission) feed one byte packet
to [AdmissionReport](../SafeVote/Format2/AdmissionReport.lean). The worker
compares the reply length and dimensions to the framing counts. Only Lean
checks the authenticated state at each ballot and decides which contest
references survive the intervening amendments. The shared signed fixture
exercises the same records across native bindings and both browser APIs.

The [amended canvass](clients.md#check-the-amended-canvass) and
[amended recount](clients.md#recount-after-amendments) extend that replay
through both closes and the count rows. Native code, the CLI and browser
Wasm call the same Lean checks. The browser reads framing counts to
validate each response and performs no separate tally arithmetic.
[Agreement](clients.md#compare-two-completed-elections) invokes two
independent replays in Lean with an explicit choice of SVT1 or SVX1.
The caller is responsible for obtaining the two copies independently.

### Format 2 recording evidence

The [native ABI](clients.md#format-2-recording-evidence), `verify-recorded` command and Wasm use [one bounded
reader](../SafeVote/Format2/Recorded.lean). Run `make verify-recorded`
for the command-line regression test. The [recorded-ballot test](../wasm/test-recorded.ts) runs the public
[two-guardian fixture](assurance.md#signed-ceremony-replay) through each
browser API. Lean derives the roster, keys and policy from the pinned
definition and the signed ceremony. The test compares the tracker, root
and position with independently computed values. It rejects changes to the
mode, pins, framing, ceremony order and encrypted part. The [history extension](assurance.md#recorded-ballot-history)
also carries earlier headers and credential changes. An earlier ballot
can still be verified as recorded after a later change voids it.
The direct and worker clients both offer `verifyMyRecording`. The host
copies the saved tracker before dispatch and only compares after a successful
Lean result. A different ballot under the same checkpoint fails that check.

The checkpoint vectors exposed a wasm32 compiler configuration error. The
pinned Lean header writes an eight-byte scalar literal into one pointer
unless its 32-bit layout is selected. That truncated SHA-512 constants and
could shorten the storage for a Keccak state. The [build](../wasm/build.py)
selects Lean’s two-word layout in all generated C modules, including the
standard library. The C++ runtime remains WASI. A [compile-time
assertion](../wasm/lean-layout.h) rejects a one-word layout. Rebuild any
older experimental modules before using them. No production cutover follows
from this fix.

## Fixed public subgroup checks

The [public proof selector](../SafeVote/Profile/PublicProof.lean) uses the
[build target](../wasm/build.py). The poll CLI keeps Lean’s native power
operation. Both installed browser modules use HACL* for individual powers
modulo the group prime. Other moduli keep Lean’s implementation.

The plain `wasm32-wasip1` comparison and portable tally profiling builds select [joint arithmetic](../SafeVote/Profile/Joint.lean) in Lean for public verification. A fixed addition chain computes the power for the subgroup order 2²⁵⁶ − 189 with 255 squarings and 12 other modular products. Lean proves equality to the original power for every base. The [four-way check](../SafeVote/Profile/Comb.lean) also shares work across public responses. See the [shared arithmetic proofs](assurance.md#shared-arithmetic).

## Public response products in the browser

The installed verifier reconstructs a proof commitment by evaluating
`a^v × b^c mod p`. The [public selector](../SafeVote/Profile/PublicProof.lean)
uses the target `wasm32-wasip1-hacl-public`. Its [range check](../SafeVote/Format2/PublicLimit.lean)
retains the Lean length and scalar checks before computing the commitments.
The [adapter](../wasm/benchmark-hacl.c) uses the pinned HACL* GenericField32
operations to keep the product in Montgomery form until the final conversion.

At each of 128 steps, the verifier squares the accumulator twice and reads
two bits from each exponent. Digits `i` and `j` select the precomputed product
at `4*i+j`. Index zero skips multiplication. The [word proof](../SafeVote/Profile/JointWords.lean)
covers reduced bases and two 256-bit exponents. The adapter delegates
larger inputs to ordinary Lean. The compiled adapter and memory operations
remain part of the [assurance boundary](assurance.md#shared-arithmetic).

**Both exponents must be public.** Lookup and branching depend on their
values. The draft uses `wasm32-wasip1-hacl` and its existing fixed-width
private operations. The [builder](../wasm/build.py) checks the linked symbols
and public exports. [Measurements](measurements/poll-load.md#joint-powers-in-the-public-verifier)
cover signed receipts and a separate 64-bit limb trial.

## Arithmetic experiments

### Fixed-width powers

Follow the [backend decision](crypto-reuse.md#4096-bit-modular-powers). Keep protocol decisions in Lean and use the upstream F* proof for a
primitive when its contract matches. The installed browser modules use the pinned [HACL* interface](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/code/bignum/Hacl.Bignum4096_32.fsti).
Its [precomputed exponentiation contract](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/code/bignum/Hacl.Bignum.SafeAPI.fst)
requires a valid Montgomery context, live buffers, disjoint memory as
specified there, a reduced base and an exponent below the declared bound.

[FixedWords](../SafeVote/Profile/FixedWords.lean) models the little-endian
32-bit words. It proves both conversion directions, exact truncation
outside the range and lossless conversion under the adapter's numeric
guards. Given the numerical contract, `power_eq` proves that all 128
output words match Lean's group power for any reduced base and any
exponent below 2²⁵⁶, including zero. For the public guardian cofactor,
`cofactor_wide` and `cofactor_fits` prove the dispatch and buffer bounds.
Given the separate wide-exponent contract, `assemble_cofactor_power`
recovers the exact result from all 128 output words. Lean checks the modulus is odd.
The theorem takes the arithmetic contract as a hypothesis. It adds no
axiom and does not import an F* proof into Lean.

#### Private draft powers

The integer draft keeps nonces, blinders, challenges and response candidates in
[32-byte scalars](assurance.md#fixed-width-integer-scalars).
[`Scalar256.power` and `powerProduct`](../SafeVote/Profile/ScalarPower.lean)
borrow one or two base and scalar pairs. The default native client and portable Wasm comparison
evaluate the Lean definitions, decoding each exponent to a natural number.
Both functions stay out of line so the installed draft can
[wrap their calls at link time](../wasm/build.py). The
[C adapter](../wasm/benchmark-hacl.c) checks all bases and byte-array
shapes first, then packs each exponent into eight words without measuring
its bit length.

The [prover](../SafeVote/Format2/ContestProof.lean) uses a single power for
the first ciphertext component. For the second, `powerProduct` computes
`(key^nonce × g^mark) mod p` inside the adapter. Every prepared draw
uses the padded 64-bit mark encoding. Both factors and
their full product stay in fixed-width buffers. Only the reduced group
element returns to Lean as a natural number.

[Proof assembly](../SafeVote/Format2/ProofAssembly.lean) uses two such
products at every branch, including the honest one. The public bound
determines the candidate labels and both scans visit every position.
The mark supplies a mask for each pair. The first scan substitutes
`(0, witness)` for the commitment calculation. The prover computes the
transcript challenge and response in 32-byte scalars. The second scan
inserts the completed response. The [equivalence proofs](assurance.md#integer-contest-proofs)
establish the same ordered responses as the generic prover. Mark checks,
group elements and the final response list still use Lean natural numbers.

The [probe](../wasm/test-hacl.c) compares the compiled adapter to Lean
at every base and exponent word position. It cubes sparse bases and
uses base 3 to exercise exponent words, since powers of −1 only check
parity. A separate call exercises each byte position and checks that
the borrowed input is unchanged. These tests supplement the model.

The [HACL* operation](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/dist/portable-gcc-compatible/Hacl_Bignum4096_32.h) has a constant-time guarantee for the exponent.
It does not cover conversion from Lean integers, proof construction, the
compiler, the browser or the complete secret path. The C implementation still needs
to be linked to the mathematical model above. Review those boundaries and
repeat on phones before considering deployment. Run `make wasm-hacl` to [compare the HACL* and portable builds](../wasm/README.md#test-the-hacl-power-operation) on Format 2 private drafts and public records.

### Paired backend measurements

These measurements predate the private scalar changes above.
On 10 December 2026 both Format 2 workers passed the HACL* and portable comparison on an Apple M5 Max. The [measurement log](measurements/format2-hacl-2026-12-10.json) records four pairs per operation in each browser, alternating which backend went first. Each time includes worker startup. The public test verifies a signed two-voter tally. The private test runs review through completion with an existing device signature. It excludes user interaction and signing latency.

| Browser | Format 2 operation | Portable median | HACL* median |
| --- | --- | ---: | ---: |
| Chromium 158 | Verify tally | 3,562 ms | 3,170.5 ms |
| WebKit 27.2 | Verify tally | 2,006 ms | 1,896.5 ms |
| Chromium 158 | Prepare and finish | 4,553.5 ms | 4,091.5 ms |
| WebKit 27.2 | Prepare and finish | 4,099.5 ms | 3,747.5 ms |

HACL* was faster in 14 of 16 pairs. Other builds ran concurrently. The largest spread was in Chromium tally verification, where the portable trial times ranged from 2,503 to 3,714 ms. Repeat [the paired run](../wasm/README.md#test-the-hacl-power-operation) on idle machines and physical phones before estimating voter wait times.

The [current native comparison](../wasm/test-native-hacl.py) exercises Format 2 drafts, tallies and the signed rehearsal, including a changed count. The older measurements below timed whole fixture
programs including startup, checks and refusals. These times cannot be
compared to one browser ballot. Each row gives the median of four pairs.
Each word width had its own control run. The test checked nonzero dispatch
counts and identical stdout and exit status for each pair.

| Native fixture | HACL* word size | Lean with GMP | Lean with HACL* |
| --- | ---: | ---: | ---: |
| Format 2 authenticated draft | 32 bits | 3.44 s | 13.76 s |
| Format 2 authenticated draft | 64 bits | 3.90 s | 8.02 s |

The 64-bit variant narrowed the native gap. Neither variant justified
replacing native GMP for speed. The [secret-path review](open-work.md#complete-the-shared-core)
remains a separate requirement on every platform.

### Try the private arithmetic in the desktop library

Use `make native-private-hacl` to build a second copy of the same client
library in `build/native-hacl/`. It takes the pinned [HACL* archive](release-kit.md#browser-arithmetic)
from `HACL` or the browser build cache. To download that source explicitly
on first use, run `./scripts/build-native.sh --private-hacl --fetch`.

Run `make draft-clients-hacl` to test the same signed draft through Python,
Rust, Swift and Kotlin. To use a subset of installed clients, pass their
names to `./scripts/check-draft-clients.sh --private-hacl python swift`
after building. Each run checks the review bytes and signed ballot and
exercises replacement and stale inputs. The launcher checks the library
and its paired runtime and rejects a copy of the ordinary library.

With both libraries built, run `python3 -IB tests/test_native_selection.py`.
It moves the candidate pair to a path containing spaces, sets the loader
search path to favor the default build and runs the signed Python session.
The test checks which files provide the draft entry point and the Lean and
GMP power symbols. It also exercises missing files, links and substitution
of the ordinary library. A separate linked-code inspection checks where the
private calls go.

The [build](../wasm/native_hacl.py) keeps the same Lean code for the
election rules and the same C interface. It substitutes 64-bit HACL*
arithmetic for the two fixed-width private operations described below.
Public verification still uses Lean with GMP. The output includes the
HACL* and KaRaMeL notices. `make native` and the release manifest continue
to use the ordinary library in `build/`.

Before the native stack clear, all four macOS arm64 bindings passed with
the same candidate. Three local links produced SHA-256
`a8db5dc536b838abb2fe0b5ffa5011b86f888d3008a365d3f7df512aee92998f`.
The ordinary library and runtime kept their previous hashes. This checks
the desktop integration. Phone latency, memory use, native scratch
cleanup and the timing of the complete private path remain open.

On macOS arm64 inspect the linked, unstripped library with

```sh
python3 -IB scripts/check-desktop-draft-routing.py build/native-hacl/libsafevote.dylib
```

The [check](../scripts/check-desktop-draft-routing.py) follows direct
calls and tail branches into the private power and product wrappers. It
also identifies the ordinary power import stub used for public work.
The build with the new stack clear passed the same four signed client sessions
and the current routing check. The default library failed because it lacks
the private HACL* routines. [Portable tests](../tests/test_desktop_draft_routing.py)
exercise the instruction checks without Xcode. They cannot establish
runtime binding, timing or memory erasure.

On Linux x86-64, use GNU binutils to inspect both files together.

```sh
python3 -IB scripts/check-linux-draft-routing.py build/native-hacl/libsafevote.so
```

The [Linux check](../scripts/check-linux-draft-routing.py) compares direct
calls and tail jumps with the expected private and public routes. It follows
the ordinary power import through its relocation slot and separately checks
the GMP path inside the sibling Lean runtime. The cross-linked x86-64 library
passed with GNU binutils 2.47. The ordinary library, a redirected proof
product and a shifted import slot failed. Use the [signed session test](../tests/test_native_selection.py)
on Linux to check the loaded files as well. The [cross-release builds](reproducible-builds.md#moving-the-host-library) passed both checks with identical private libraries.

### Native drafts with fixed-width scalar operations

The [mixed build](../wasm/test-native-hacl.py) keeps ordinary Lean and GMP
for public verification. Only two Lean operations switch to HACL*. The first
raises a public base to a 32-byte exponent. The second multiplies two such
powers and reduces the full product before returning it to Lean. The
[authenticated draft fixture](../tests/AuthenticatedDraft.lean) exercised
36 single powers and 180 products per run, or 396 fixed-width powers.
It checked signing bytes, trackers, submitted ballots and refusals.

The [single-contest check](../tests/NativeContest.lean) holds the test seed,
election inputs and contest size fixed. A blank ballot and either selection
each require three single powers and 15 products. Each of the three encrypted
parts must be distinct and match all 2,489 bytes from ordinary Lean. An
overvote must fail before either callback runs. Equal dispatch counts do
not imply equal execution times.

An [untimed routing check](../wasm/test-native-routing.c) observes calls
from the generated `Profile.Crypto` module. The two-option fixture needs
three ordinary public powers in order. Startup computes the generator
inverse, the test sets up the election key, then Lean checks that the key
belongs to the group. The check verifies the operands without logging
them. A control linked without the fixed-width callbacks stops at the first
unexpected power. A second probe observes the compiled calls in `ContestProof`
and `ProofAssembly` separately. It checks all three two-option choices,
twelve authenticated drafts and a [four-of-twelve contest](../wasm/NativeWideContest.lean).
Omitting just the commitment trace still gives the right total number of
operations and the same ballot bytes. Checking the ordered callers catches
that difference.

At both word sizes the wider contest matched all 14,399 bytes from native
Lean. Its 13 draws used 13 single powers and 13 power products. The
24 selection branches and five aggregate branches used 58 more products
for their commitments. Public verification through `Profile.Crypto` used
143 ordinary powers including setup, with no private callbacks. Changing
the last response byte and recomputing the part digest reached the same
143 calls and failed verification. These tests exercise selected compiled
callers on the host. They leave other modules and phone builds open.

On an Apple M5 Max running macOS arm64 with Lean 4.36.0, each row used four
pairs with alternating order. Times include process startup and the full
fixture. Other tests shared the host. Values give medians and ranges.

| HACL* word size | Ordinary Lean and GMP | Mixed build |
| --- | ---: | ---: |
| 64 bits | 3.77 s (3.67–6.45) | 4.67 s (4.53–5.89) |
| 32 bits | 3.51 s (3.44–4.93) | 6.05 s (5.76–7.14) |

The 64-bit mixed build took about 24% longer than its control. This makes
it the first native candidate to [measure on phones](native-arithmetic.md).
The shipping native library still uses Lean and GMP. A timing comparison
cannot establish whether an implementation keeps secrets private.

[Lean](../SafeVote/Profile/NativeScalarWords.lean) proves that loading the
32 bytes into four 64-bit words preserves the scalar, including leading zeros.
The power and product results assume reduced bases and the numerical
contracts for exponentiation, multiplication and reduction. At each word
size the C probe compared 43 powers and eight products against Lean and
required nine invalid inputs to trap. Eight threads also raced to initialize
the same context and checked all 16 results against Lean.
The proofs cover the mathematical
model. The adapter, memory handling and compiled timing need separate review.

### HACL* context and buffer review

The [browser adapter](../wasm/benchmark-hacl.c) uses the [pinned archive](../wasm/build.py).
The archive matched the expected digest for HACL* commit
`f557259007db9933442dde10aa995c1b00bd3446`, SHA-256
`194ea0fe7e79b2a3f385712f9e47258a4a138a3633358a689ce0a52937efd4f4`.

- **Construction.** The adapter selects the public group modulus and checks
  it is odd and exactly 4096 bits, satisfying the [numeric precondition](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/code/bignum/Hacl.Spec.Bignum.MontArithmetic.fsti#L16-L33).
  [F* initialization](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/code/bignum/Hacl.Bignum.MontArithmetic.fsti#L139-L154)
  requires a live input and an eternal allocation region. On successful allocation
  the [generated C](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/dist/portable-gcc-compatible/Hacl_Bignum4096_32.c#L1074-L1115)
  owns the copied modulus and Montgomery constants. No pointer to the
  temporary modulus array escapes.
- **Each power.** The [precomputed operation](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/code/bignum/Hacl.Bignum.SafeAPI.fst#L257-L276)
  requires a live, valid 128-word context and a reduced base. Scalars use
  eight words at a fixed 256-bit width. [Guardian openings](../SafeVote/Format2/ReadyBase.lean)
  raise a public hash to the 3,841-bit cofactor `(p − 1) / q`. The adapter
  checks that exact value before using a 128-word exponent at 4,096 bits.
  Every other oversized exponent traps. The base and result each occupy
  128 words. All three buffers are separate, least significant word first,
  and disjoint from the context. The primitive may write only the result.
- **Product of powers.** The draft reuses the base buffer only after the
  first power finishes. Two separate 128-word results feed
  [`Hacl_Bignum4096_32_mul`](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/code/bignum/Hacl.Bignum4096_32.fsti#L90-L94).
  [`Hacl_Bignum4096_32_mod_precomp`](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/code/bignum/Hacl.Bignum4096_32.fsti#L191-L196)
  reduces the full 256-word product into a separate 128-word output
  using the same public context. The [Lean model](assurance.md#shared-arithmetic)
  assumes both numerical contracts.
- **Lifetime.** Wasm retains the public context until worker disposal. Native
  `pthread_once` publishes one immutable context and registers `atexit` cleanup.
  The modulus must remain initialized during use. All callers must finish
  before cleanup, including any exit handlers using the adapter. The atomic
  counter provides no shutdown synchronization.
- **Temporary data.** On normal return, volatile writes clear the adapter’s
  base, scalar and result buffers, including both factors and the wide
  product. The private native path also clears a fresh 16 KiB stack array. A
  [simulator probe](native-arithmetic.md#checking-the-native-scratch-clear) checked
  that this overlaps the observed work arrays. Copies in Lean, deeper library
  frames or registers may remain.

**Allocation failures.** The initializer uses both limb allocations before
returning the context. Checking only its return value misses those failures.
When force-included while compiling the vendor C, the
[allocation guard](../wasm/hacl-alloc.h) overrides the
[KaRaMeL allocation hooks](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/dist/karamel/include/krml/internal/target.h#L62-L68)
and traps immediately on any null result. The [isolated probe](../wasm/test-hacl-alloc.c) injects failure at each
of the two array allocations and the context allocation. Native and Wasm
both trapped in all three cases and passed a normal calculation. Discard a trapped Wasm instance. A native trap terminates the process.

The optional native 64-bit
[interface](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/dist/portable-gcc-compatible/Hacl_Bignum4096.h)
uses 64 words for the modulus, base and output and four for the exponent.
`Wide.bridge` relates the 64-bit conversion to the same number of bytes
in 32-bit words. `Wide.assemble_power` gives the natural number under
the corresponding numerical contract. The source review above concerns
the 32-bit implementation.

**Open obligations.** Confirm the guard is present in each artifact, test Wasm
memory exhaustion and bound stack use. Reproduce extraction and compilation,
connect the actual C conversions and power call to [Lean's conditional arithmetic proof](../SafeVote/Profile/FixedWords.lean),
and assess timing across the entire secret path. The [upstream timing claim](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/dist/portable-gcc-compatible/Hacl_Bignum4096_32.c#L1179-L1208)
covers the exponent within the primitive. It leaves the wrapper, compiler and
browser outside that claim.

## Conditions for real use

Developer preview measurements cover synthetic elections. Evaluate public recounting and private sealing separately. For sealing, measure through the self-check against the [draft device budgets](spec/06-ballot.md#69-bounds-on-the-voters-device) of 4 seconds for the typical reference ballot and 10 seconds for the longest. Two contests on a laptop cannot establish either target. For recounting, set and test budgets per record size, including time to first progress, cancellation and peak memory.

1. Compare exact outputs against native Lean for valid records, every receipt outcome, malformed framing, size boundaries, wrong pins, substituted ballots and altered totals. Compare the exact signing input and tracker, then check the signed submission through admission and recount. Exercise failure, cancellation, repeated calls and parallel requests in Chromium and WebKit, offline and served.
2. Measure compressed download, initialization, peak memory, progress, sealing and recount latency on physical phones and larger elections. Demonstrate a bounded streaming path. Record the target, workload and regression budget before making a performance exception.
3. Audit the runtime, integer backend, worker imports, entropy and key boundary. Require a reviewed constant-time backend for secret operations on each target. Equivalence and speed tests cannot establish timing safety. Worker termination limits lifetime and cannot guarantee erasure of all copies.
4. Pin and reproduce the released artifact, verify its integrity and exercise the supported browser security policies. Keep independent conformance data. Any exception must document measured evidence, scope, owner and a condition for retirement.

The Lean kernel checks specific statements about definitions under their stated assumptions. It does not verify the compiler, Wasm runtime, host, entropy source or device. See [assurance](assurance.md) and [remaining work](open-work.md#first-priority--one-lean-core).
