# One Lean core for casting and checking

The voter should run the definitions we prove things about. Implement each protocol rule once in Lean. Compile it for the device and exchange bounded bytes with the host. This applies to **sealing a ballot as well as recounting**, including the encodings, hashes, proofs, signature checks and log checks those operations use.

| Host | Execution path | Responsibility |
| --- | --- | --- |
| Browser | Lean-generated C compiled to WebAssembly in a dedicated worker | Provide fresh randomness, keep choices and seeds private, request a signature over the reviewed ballot header, move bytes and show progress. Terminate the worker on cancellation or error. |
| Swift, Kotlin via JNI, Rust, Python | [Native C ABI](clients.md) by default | Manage buffers and threads. Test on each target OS and architecture. Use the same Wasm module where isolation or packaging makes it preferable. |
| Node TypeScript | Local Lean executable with bounded Format 2 requests | Pass the expected mode, independent definition and election pins and original record. The service can transport evidence but cannot supply the voter's verdict. |

The [binary format 2 client](../wasm/README.md#use-the-experimental-format-2-verifier) accepts raw bytes and invokes Lean for CBOR and log-entry validation, inclusion, consistency, signed checkpoints, recorded-entry receipts, a [bounded recorded-ballot replay](../wasm/README.md#recorded-ballot-evidence), [two-view comparison](../wasm/README.md#compare-two-witnessed-recordings), the [signed integer recount](../wasm/README.md#recount-a-signed-integer-election) and [agreement between completed records](../wasm/README.md#compare-two-completed-elections). The native clients and browser call the same Lean checks. The separate module contains no vector command parser. Both engines matched native Lean on 483 encoding and entry cases and 206 proof decisions. The caller authenticates the module and checkpoint policy. Use the root returned by a successful checkpoint verification. Keep the client in a disposable worker until memory and cancellation budgets are established.

The [Format 2 private draft](assurance.md#preparing-against-a-witnessed-prefix)
runs in the [native test adapter](clients.md#private-format-2-test-sessions) and [isolated browser worker](../wasm/README.md#private-format-2-review). Keep the public evidence module free of seeds,
marks and signing keys. The [one-shot session](assurance.md#one-shot-review-session) holds the
draft across review. Completion takes the token, a freshly checked
public prefix and the platform signature. The host
must never rebuild the signed statement from display fields. Retire the
draft if the authenticated prefix changes. After completion persist only
the exact submission needed for a retry under the existing privacy rules.

The running format has one Lean ballot and recount implementation. No host can select an alternative ballot or recount algorithm. Keep independent specification vectors and expected results. Native and Wasm parity tests cover adapters, compilation and arithmetic differences. A shared protocol error can pass both.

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
| Browser public verification | Portable Lean arithmetic with public proof optimizations. | Measure signed records at realistic sizes, cancellation and peak memory. |
| Browser sealing | Portable Lean arithmetic in the private draft worker. | Compare against native ballot bytes. Review the complete secret path and measure on phones before real use. |
| Native sealing | Ordinary Lean arithmetic in synthetic tests. | Compare vetted constant-time paths independently. Public verification speed does not qualify GMP for private exponents. |

### Why speed changes by platform

For a large modular power, [Lean's runtime](https://github.com/leanprover/lean4/blob/611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9/src/runtime/object.cpp#L1629-L1642)
calls `mpz::powm`. The Mac executable calls
[GMP's `mpz_powm`](https://github.com/leanprover/lean4/blob/611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9/src/runtime/mpz.cpp#L216-L222).
The [ordinary Wasm build](../wasm/build.py) compiles without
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
assumptions, Lean proofs and checks on the compiled code. The format 2 developer rehearsal currently uses the portable private and public reactors. Promote the accelerated builds after measuring those same operations and checking their outputs.

## Browser rollout

`make dev` builds the format 2 rehearsal independently. The [builder](../scripts/build-dev.ts) checks the dependency graphs for the service, page and workers. The browser receives the private and public Lean modules inside one integrity-checked script. The [journey](../scripts/dev/journey.ts) saves the initial pins, retries the exact signed return and matches both trackers against [Lean’s final report](spec/tally-wire.md#check-which-ballots-counted). Each [test voter signer](../remote/format2/device-child.ts) generates its key in a separate local process. The host still controls the exercise. Test guardian secrets are public.

`make web` builds only the Format 2 rehearsal, receipt checker, voter site and organizer dashboard. The [developer guide](development.md#pick-a-starting-point) lists each output directory. The [release manifest](reproducible-builds.md) uses `make web`.

The [browser file reader](../ui/format2-voter/assignment.ts) checks the exact assignment bytes against a separately supplied SHA-256 code. The [voter session](../ui/format2-voter/session.ts) then uses Lean to check the assignment against the witnessed history before showing the ballot. The [browser host](../ui/format2-voter/app.tsx) hands the voter a request for a separate signing device. Once the signature has been checked, the session saves an [encrypted copy](../ui/format2-voter/retry.ts) of the exact signed submission before sending it. A retry reuses those bytes.

The running service uses Lean for the Format 2 codec, log and election rules. The [independent TypeScript test oracles](../tests/reference/README.md) supply vectors and expected results for differential checks. They are excluded from the deployed clients. The [Format 1 tabulator](../SafeVote/Box/Tabulate.lean) remains available to reference tests through `safevote-reference`.

### Checking a saved receipt

The [offline checker](../ui/receipt/README.md) replays a signed Format 2 record in a disposable worker. Supply the definition pin and election code independently. The [session](../ui/receipt/session.ts) matches the tracker and revision only after verification. A missing tracker and a recorded ballot that did not count are separate outcomes.

Run `make receipt-test` for [session checks](../ui/receipt/test-session.ts) and [browser checks](../ui/receipt/test-browser.ts) in Chromium and WebKit.

## What crosses the boundary

- **Recount.** Supply the independently obtained definition pin and election code with the original signed Format 2 record. Lean verifies the history, close and tally. For a [saved receipt](#checking-a-saved-receipt), match the tracker and revision against the verified ballot dispositions. Reject malformed replies, worker failures and exhausted budgets without displaying a server total as verified.
- **Seal.** Supply the [private draft](clients.md#private-format-2-test-sessions) with a fresh 32-byte seed from the platform, the witnessed history, credential and choices. Lean validates the context and choices, derives the randomness, and prepares and checks the encrypted ballot. Keep the seed and marks out of requests to the service, persistent UI state and logs.
- **Authorize.** The platform signs the exact input returned with the tracker under the ballot-header context. A tracker alone cannot authorize the ballot. Complete the one-shot draft with the signature and a fresh copy of the witnessed history. After uncertain delivery, retry with the same signed submission.

## Why compile ahead of time

The [Lean FFI](https://lean-lang.org/doc/reference/latest/Run-Time-Code/Foreign-Function-Interface/) exposes generated C functions with explicit ownership. Pin the compiler, matching runtime, standard library and target SDK together. The [upstream Emscripten configuration](https://github.com/leanprover/lean4/blob/v4.36.0/src/CMakeLists.txt) uses threads. [Emscripten's browser requirements](https://emscripten.org/docs/porting/pthreads.html) include cross-origin isolation for shared memory. SafeVote must also work from a local file. A single-threaded WASI reactor in a worker avoids shared memory and a server requirement. Restrict imports and expose only the operations the page needs.

An earlier Format 1 experiment used the [matching Lean VIR interpreter](https://github.com/leanprover/lean-vir/releases/tag/v4.36.0). It needed a proved substitution for modular exponentiation and extra source preparation. On an Apple M5 Max, three runs per engine on the [sample election](../examples/box-1/) took 11.3–11.8 seconds in WebKit 27.2 and 13.5–14.2 seconds in Chromium 158. The retired TypeScript implementation took 0.93–0.94 and 1.42–1.43 seconds respectively. Native Lean took about 0.35 seconds including startup. Cases were counted, superseded and one altered total. These local measurements exclude browser download time. They justify testing direct compilation before committing to an interpreter.

## Measured browser prototype

Run [the browser checks](../wasm/README.md#try-it) with `make wasm-test` to exercise private Format 2 drafts and public verification. The suite also compares native Lean and Wasm on 300 signed tally cases in Node, including altered records. Use `make fuzz` for a longer comparison and `make wasm-profile` to [measure a signed recount](../wasm/README.md#profile-the-signed-recount-locally).

Run `make wasm-draft-device-test` and `make wasm-tally-device-test` to check the standalone [ballot](../wasm/README.md#time-a-private-test-ballot-on-a-phone) and [tally](../wasm/README.md#test-a-signed-tally-on-a-phone) pages in desktop browsers. Measure them on the intended devices before drawing conclusions about phone performance.

The separate [format 2 worker](../wasm/README.md#use-the-experimental-format-2-verifier) accepts public binary records only. It keeps one Lean instance per session and accepts one request at a time. Aborting, timing out or receiving a malformed reply ends the session. In both Chromium and WebKit the direct and worker clients matched native Lean on 483 encoding and log-entry checks and 206 Merkle decisions. The same paths agree on 11 checkpoint cases with real composite signatures and check the signed two-entry and three-entry views of the [native lock fixture](../tests/fixtures/lock.txt). The host supplies trusted worker and module bytes and an independently authenticated origin, intake key, witness list and threshold. The [13 receipt cases](../wasm/test-receipt.ts) exercise the signed entry at index two, substitutions and an authenticated leaf that fails entry decoding. Lean checks the canonical entry, path, position, note and quorum together. This establishes inclusion at that checkpoint. Freshness, consistency, ballot verification and counting remain separate.

### Format 2 private review on desktop

On 10 December 2026 the [offline device page](../wasm/README.md#time-a-private-test-ballot-on-a-phone)
ran three complete trials per engine on an Apple M5 Max with macOS 27.2.1.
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
the platform power routine. Secret scalars and simulated proofs stay on
the original path.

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

## Historical Format 1 measurements

The [original measurements](https://github.com/SafeVote/safevote/blob/cb9424f844a48f80bf861db0d9fa43cf3c085d1c0437a4c8b214289be0e2be17/docs/shared-core.md#historical-format-1-measurements) cover the retired streaming reader, sealer and TypeScript comparison. For current performance, [measure a signed Format 2 record](benchmark.md).

### Fixed public subgroup checks

Format 2 still uses the [public arithmetic](../SafeVote/Box/Joint.lean) developed during those experiments. A fixed addition chain computes the power for the subgroup order 2²⁵⁶ − 189 with 255 squarings and 12 other modular products. Lean proves equality to the original power for every base. The [four-way check](../SafeVote/Box/Comb.lean) also shares work across public responses. Preserve the proofs when retiring the remaining historical modules.

## Arithmetic experiments across formats

### Fixed-width powers

Follow the [backend decision](crypto-reuse.md#4096-bit-modular-powers). Keep protocol decisions in Lean and use the upstream F* proof for a
primitive when its contract matches. The preferred candidate for the
4096-bit group is the pinned [HACL* interface](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/code/bignum/Hacl.Bignum4096_32.fsti).
Its [precomputed exponentiation contract](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/code/bignum/Hacl.Bignum.SafeAPI.fst)
requires a valid Montgomery context, live buffers, disjoint memory as
specified there, a reduced base and an exponent below the declared bound.

[FixedWords](../SafeVote/Profile/FixedWords.lean) models the little-endian
32-bit words. It proves both conversion directions, exact truncation
outside the range and lossless conversion under the adapter's numeric
guards. Given the numerical contract, `power_eq` proves that all 128
output words match Lean's group power for any reduced base and any
exponent below 2²⁵⁶, including zero. Lean checks the modulus is odd.
The theorem takes the arithmetic contract as a hypothesis. It adds no
axiom and does not import an F* proof into Lean.

The [probe](../wasm/test-hacl.c) compares the compiled adapter to Lean
at every base and exponent word position. It cubes sparse bases and
uses base 3 to exercise exponent words, since powers of −1 only check
parity. These tests supplement the model. Review the adapter's C calls,
memory, and the path from the verified source to each binary separately.

An earlier Format 1 experiment called [HACL*'s 4096-bit operation](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/dist/portable-gcc-compatible/Hacl_Bignum4096_32.h)
for standalone powers modulo the group prime. The [adapter](../wasm/benchmark-hacl.c)
checks the base and uses a fixed 256-bit exponent bound. The portable Lean
joint products and subgroup chain handled public proofs in that experiment. The two builds
agreed with native ballot bytes on the same synthetic inputs on an M5 Max.
Each cell is one uninstrumented run in milliseconds. The builds ran separately.

| Browser | Contests | Portable seal + check | Experimental seal + check | Experimental total |
| --- | ---: | ---: | ---: | ---: |
| Chromium 158 | 5 | 4,181 + 1,868 | 1,563 + 2,042 | 3,605 |
| WebKit 27.2 | 5 | 3,659 + 1,880 | 1,285 + 1,805 | 3,090 |
| Chromium 158 | 16 | 12,165 + 5,307 | 3,492 + 5,377 | 8,869 |
| WebKit 27.2 | 16 | 9,984 + 5,229 | 3,230 + 5,426 | 8,656 |

Most of the saving came from sealing. In a separate instrumented two-contest
run all 64 standalone sealing powers used the adapter. Joint products took
66% of the local check and the subgroup chain another 25%. The experimental
module was 2,894,022 bytes (SHA-256 prefix `04be4ad9`).

In a separate Format 1 build that also used HACL* for public powers, the profiler counted 82 adapter calls for sealing,
101 for checking, 115 for challenge and 362 for recount. Eleven non-group
powers remained on Lean in the recount. The uninstrumented 16-contest
times were 13.405 seconds in Chromium and 7.284 in WebKit. Five contests
took 2.938 and 4.749 seconds respectively. Concurrent builds also slowed
the controls. These runs do not establish which variant was faster.

The upstream constant-time scope covers the exponent in that primitive.
It does not cover conversion from Lean integers, proof construction, the
compiler, the browser or the complete secret path. The C implementation still needs
to be linked to the mathematical model above. Review those boundaries and
repeat on phones before considering deployment. Run `make wasm-hacl` to [compare the HACL* and portable builds](../wasm/README.md#test-the-hacl-power-operation) on Format 2 private drafts and public records.

### Paired backend measurements

On 10 December 2026 both Format 2 workers passed the HACL* and portable comparison on an Apple M5 Max. The [measurement log](measurements/format2-hacl-2026-12-10.json) records four pairs per operation in each browser, alternating which backend went first. Each time includes worker startup. The public test verifies a signed two-voter tally. The private test runs review through completion with an existing device signature. It excludes user interaction and signing latency.

| Browser | Format 2 operation | Portable median | HACL* median |
| --- | --- | ---: | ---: |
| Chromium 158 | Verify tally | 3,562 ms | 3,170.5 ms |
| WebKit 27.2 | Verify tally | 2,006 ms | 1,896.5 ms |
| Chromium 158 | Prepare and finish | 4,553.5 ms | 4,091.5 ms |
| WebKit 27.2 | Prepare and finish | 4,099.5 ms | 3,747.5 ms |

HACL* was faster in 14 of 16 pairs. Other builds ran concurrently. The largest spread was in Chromium tally verification, where the portable trial times ranged from 2,503 to 3,714 ms. Repeat [the paired run](../wasm/README.md#test-the-hacl-power-operation) on idle machines and physical phones before estimating voter wait times.

#### Historical comparisons

On 10 December 2026 an Apple M5 Max ran the historical Format 1 browser comparison.
Each pair alternated which implementation ran first. Both used the
same synthetic box-1 marks and draws, fresh pages and workers. Every
unsigned ballot matched the native reference bytes. The portable module
digest starts with `577348836ed9`, the HACL* module with `250c7f94040e`.
The latter retains the Lean public verification optimizations.

| Browser | Contests | Pairs | Seal only, portable → HACL* | Seal plus self-check, portable → HACL* |
| --- | ---: | ---: | ---: | ---: |
| Chromium 158 | 2 | 4 | 1.86 → 0.75 s | 2.62 → 1.48 s |
| WebKit 27.2 | 2 | 4 | 1.47 → 0.63 s | 2.19 → 1.32 s |
| Chromium 158 | 16 | 2 | 14.36 → 4.61 s | 19.38 → 9.60 s |
| WebKit 27.2 | 16 | 2 | 14.39 → 4.61 s | 19.25 → 10.12 s |

These are medians for two named choices plus a blank per contest.
Concurrent tests affected timing. Individual 16-contest HACL* totals
ranged from 7.06 to 12.14 seconds across the two engines. Repeat on
idle physical phones before deciding whether the 10-second budget holds.

The [current native comparison](../wasm/test-native-hacl.py) exercises Format 2 drafts, tallies and the signed rehearsal, including a changed count. The older measurements below timed whole fixture
programs including startup, checks and refusals. These times cannot be
compared to one browser ballot. Each row gives the median of four pairs.
Each word width had its own control run. The test checked nonzero dispatch
counts and identical stdout and exit status for each pair.

| Native fixture | HACL* word size | Lean with GMP | Lean with HACL* |
| --- | ---: | ---: | ---: |
| Box-1 sealing and checks | 32 bits | 1.39 s | 9.06 s |
| Box-1 sealing and checks | 64 bits | 1.31 s | 4.46 s |
| Format 2 authenticated draft | 32 bits | 3.44 s | 13.76 s |
| Format 2 authenticated draft | 64 bits | 3.90 s | 8.02 s |

The 64-bit variant narrowed the native gap. Neither variant justified
replacing native GMP for speed. The [secret-path review](open-work.md#complete-the-shared-core)
remains a separate requirement on every platform.

### HACL* context and buffer review

The [synthetic adapter](../wasm/benchmark-hacl.c) uses the [pinned archive](../wasm/build.py).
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
  requires a live, valid 128-word context. The adapter enforces `a < p` and
  `e < 2²⁵⁶` with a fixed 256-bit bound. The base, exponent and result occupy
  separate live stack arrays of 128, eight and 128 words, least significant
  first, disjoint from the context. The primitive may write only the result.
- **Lifetime.** Wasm retains the public context until worker disposal. Native
  `pthread_once` publishes one immutable context and registers `atexit` cleanup.
  The modulus must remain initialized during use. All callers must finish
  before cleanup, including any exit handlers using the adapter. The atomic
  counter provides no shutdown synchronization.
- **Temporary data.** Volatile writes clear the three arrays on normal return.
  Copies in Lean, library scratch space or registers may remain.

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
