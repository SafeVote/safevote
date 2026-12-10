# One Lean core for casting and checking

The voter should run the definitions we prove things about. Implement each protocol rule once in Lean. Compile it for the device and exchange bounded bytes with the host. This applies to **sealing a ballot as well as recounting**, including the encodings, hashes, proofs, signature checks and log checks those operations use.

| Host | Execution path | Responsibility |
| --- | --- | --- |
| Browser | Lean-generated C compiled to WebAssembly in a dedicated worker | Provide fresh randomness, keep openings private, authorize the tracker, move bytes and show progress. Terminate the worker on cancellation or error. |
| Swift, Kotlin via JNI, Rust, Python | [Native C ABI](clients.md) by default | Manage buffers and threads. Test on each target OS and architecture. Use the same Wasm module where isolation or packaging makes it preferable. |
| Node TypeScript | Local Lean executable with a streaming reader | Pass the independent election pin and original record. The service can transport evidence but cannot supply the voter's verdict. |

The [experimental binary format 2 client](../wasm/README.md#use-the-experimental-format-2-verifier) accepts raw bytes and invokes Lean for CBOR and log-entry validation, inclusion, consistency, signed checkpoints, recorded-entry receipts, a [bounded recorded-ballot replay](../wasm/README.md#recorded-ballot-evidence), [two-view comparison](../wasm/README.md#compare-two-witnessed-recordings), the [signed integer recount](../wasm/README.md#recount-a-signed-integer-election) and [agreement between completed records](../wasm/README.md#compare-two-completed-elections). The native clients and browser call the same Lean checks. The separate module contains no vector command parser. Both engines matched native Lean on 483 encoding and entry cases and 206 proof decisions. The caller authenticates the module and checkpoint policy. Use the root returned by a successful checkpoint verification. Keep the client in a disposable worker until memory and cancellation budgets are established.

The [Format 2 private draft](assurance.md#preparing-against-a-witnessed-prefix)
runs in the [native test adapter](clients.md#private-format-2-test-sessions) and [isolated browser worker](../wasm/README.md#private-format-2-review). Keep the public evidence module free of seeds,
marks and signing keys. The [one-shot session](assurance.md#one-shot-review-session) holds the
draft across review. Completion takes the token, a freshly checked
public prefix and the platform signature. The host
must never rebuild the signed statement from display fields. Retire the
draft if the authenticated prefix changes. After completion persist only
the exact submission needed for a retry under the existing privacy rules.

The classic web build still uses TypeScript for the running format. Treat those algorithms and the existing TypeScript CBOR and log checks as migration references. Freeze new ports. Keep independent specification vectors, adversarial fixtures and differential tests after migration. Native and Wasm agreement tests compiler and adapter differences. They share protocol bugs. Independent reviewers must be able to implement the public specification without trusting either binary.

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
| Browser public verification | Portable Wasm with proven Lean optimizations for public data. | Keep this baseline. Measure a replacement on signed records at realistic sizes, including cancellation and peak memory. |
| Browser sealing | The opt-in Wasm voter uses portable Lean arithmetic. | Prioritize the direct HACL* 4096-bit operation. Require byte agreement, reviewed secret handling and phone measurements before switching. |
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
assumptions, Lean proofs and checks on the compiled code. The default
developer site still uses TypeScript during the migration below.

## Browser rollout

| Local rehearsal | Recount | Ballot preparation and challenge checks |
| --- | --- | --- |
| `make dev` | TypeScript | TypeScript |
| `make wasm-recount-dev` | Lean/Wasm | TypeScript |
| `make wasm-dev` | Lean/Wasm | Lean/Wasm |

All three use `sv-box-1`. The [recount-only build](../wasm/README.md#try-it) lets us test the public verifier independently of secret arithmetic. It preserves the same ballot preparation path as the classic site. Both Wasm builds fail a recount if the worker cannot run. The server still uses the TypeScript tally implementation for its own work. The experimental format 2 verifier has a separate entry point.

In the full Wasm build, the [host script](../remote/platform.ts) supplies
credentials, election configuration, signing and receipts. Only the
[Wasm adapter](../wasm/voter.ts) installs the ballot API. If that script
fails to load, the host alone cannot prepare, check or challenge a ballot.
The [build](../scripts/build-web.ts) checks the entire browser import graph
for the [classic ballot engine](../remote/protocol.ts) and the classic
recount. The [offline test](../wasm/test-voter.ts) loads the host without
the adapter and also exercises worker failure after installation.
The separate `remote-1` practice verifier and shared TypeScript primitives
still ship. Removing the box-1 engines from this build does not delete
the reference implementations or switch the default.

For one local build of the portable reactor (`7dee0165a57b9fa577c8338f02c48f79b95be289101a7839aed6caf6f817b650`), the embedded recount script measured 579,339 bytes compressed for recount alone and 580,027 bytes for both operations, compared with 2,025 bytes for the classic script. Measure after each build with `gzip -n -9 -c build/web/remote/recount.js | wc -c`. This measures a single asset. Both experiments still carry the full module. The public-only build separates how it is used and allows independent device testing.

### Stopping a recount

**Stop checking** cancels the current receipt check. The voter can retry immediately. Stopping a check leaves the ballot and saved receipt unchanged and gives no verdict. The [session](../remote/client/logic/session.ts) and [browser host](../remote/client.tsx) propagate an abort signal through record retrieval and verification and discard results from a stopped attempt. A late answer must never replace a newer result.

The Lean client terminates the Wasm worker on abort. The classic verifier checks for cancellation between rows. A blocked host call may outlive the attempt. The [session tests](../tests/voter/count.ts) exercise stale completions and the [browser tests](../tests/test_remote_browser.ts) interrupt a fetch and a file read before a successful retry. Device measurements are still needed to establish when CPU and memory are released.

## What crosses the boundary

- **Recount.** Take the independently obtained pin, an optional private receipt and the ordered, LF-terminated public bytes. Feed the same Lean `Box.Reader` used by the CLI. Require the verified result, close, counts and receipt disposition or a refusal. A trap, malformed answer, exhausted budget or unavailable module is a failed check. Never retry through another algorithm or accept a server total. Bound memory before copying and feed chunks directly from the file stream.
- **Seal.** The host gets cryptographic randomness from the platform. For `sv-box-1` it supplies fresh random scalars for encryption and proofs. The [format 2 draft](spec/03-context-hashing.md) instead specifies one fresh 32-byte seed per preparation with context-bound derivation in Lean. Keep the two formats distinct. Lean validates the context, choice ranges and randomness shape, builds the ciphertexts and proofs and returns the unsigned body. The device retains the openings for a possible challenge. Destroy a challenged draft and use fresh randomness before casting. Never transmit marks, seed, openings or signing keys, or put them in logs or persistent UI state.
- **Authorize.** Keep passkeys, voting credentials, signing, storage, user interaction and delivery in the platform. Sign only the tracker of the reviewed body. A retry after uncertain delivery must reuse the saved signed envelope. Intake, publication, witnesses and any ledger remain outside this core.

## Why compile ahead of time

The [Lean FFI](https://lean-lang.org/doc/reference/latest/Run-Time-Code/Foreign-Function-Interface/) exposes generated C functions with explicit ownership. Pin the compiler, matching runtime, standard library and target SDK together. The [upstream Emscripten configuration](https://github.com/leanprover/lean4/blob/v4.36.0/src/CMakeLists.txt) uses threads. [Emscripten's browser requirements](https://emscripten.org/docs/porting/pthreads.html) include cross-origin isolation for shared memory. SafeVote must also work from a local file. A single-threaded WASI reactor in a worker avoids shared memory and a server requirement. Restrict imports and expose only the operations the page needs.

We also tried the [matching Lean VIR interpreter](https://github.com/leanprover/lean-vir/releases/tag/v4.36.0). It needed a proved substitution for modular exponentiation and extra source preparation. On an Apple M5 Max, three runs per engine on the [sample election](../examples/box-1/) took 11.3–11.8 seconds in WebKit 27.2 and 13.5–14.2 seconds in Chromium 158. The existing TypeScript path took 0.93–0.94 and 1.42–1.43 seconds respectively. Native Lean took about 0.35 seconds including startup. Cases were counted, superseded and one altered total. These local measurements exclude browser download time. They justify testing direct compilation before committing to an interpreter.

## Measured browser prototype

Run [the pinned build](../wasm/README.md) with `make wasm-test`. The voter bundle embeds the module inside its integrity-checked script and works from disk. A fresh Lean worker checks the actual unsigned ballot before review and again on challenge. On challenge Lean also checks the ciphertexts against the private openings and marks. The platform handles configuration display, tracker authorization and credential operations. The Wasm rehearsal compares two builds of the same algorithm. The classic rehearsal compares different implementations.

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

For the streaming module, the 86,276-byte sample with three admissions gave these wall times. Each case ran once per engine with a new worker. This is a development baseline on the same Mac. Browser timings include worker startup and exclude download.

| Operation | Chromium 158 | WebKit 27.2 |
| --- | ---: | ---: |
| Counted receipt | 10.43 s | 8.55 s |
| Superseded receipt | 10.39 s | 8.54 s |
| Reject a changed total | 9.99 s | 8.16 s |
| Seal two contests | 2.93 s | 2.39 s |

The module was 2,844,007 bytes, about 400 kB gzip compressed before embedding. Two local worktrees produced the same SHA-256. A direct ABI run ended at 9,306,112 bytes of linear memory for the superseded receipt. This excludes browser memory and is not peak usage. Lean's portable integer runtime repeatedly divides large integers during modular exponentiation. In a separate local Node experiment, linking the same code with a portable GMP 6.3.0 build reduced one superseded recount from 10.31 to 3.26 seconds. That build is outside the repository. It establishes a performance lead only. Benchmark candidate arithmetic backends on the target devices and review their timing behavior, licensing and reproducibility before adoption.

### What limits speed

We repeated the comparison in the browser, keeping Lean, the streaming reader, worker and test cases fixed. For this local experiment only, the runtime C++ files used `LEAN_USE_GMP` and linked a portable [GMP 6.3.0](https://gmplib.org/) static build for wasm32-wasi with assembly disabled. The [local benchmark](../wasm/README.md#repeat-the-arithmetic-experiment) takes an externally built GMP archive and discards the linked module after testing. No GMP source or artifact was added. Both builds matched native answers including the changed-total refusal.

| Same operation with GMP | Chromium 158 | WebKit 27.2 |
| --- | ---: | ---: |
| Counted receipt | 3.33 s | 3.27 s |
| Superseded receipt | 3.34 s | 3.28 s |
| Reject a changed total | 3.21 s | 3.18 s |
| Seal two contests | 0.85 s | 0.79 s |

In another run, allowing the Wasm compiler to use a single 64-bit product for two 32-bit limbs in GMP reduced the counted case to **2.07 s in Chromium and 2.00 s in WebKit**. Sealing took 0.55 s and 0.48 s respectively. Both browsers still matched native Lean on the original cases. The [expanded browser suite](../wasm/test-browser.ts) also checks all five receipt outcomes on the regular portable module, rejects forged and cross-election receipts and a wrong pin, and runs concurrent checks in isolated workers.

Changing the arithmetic backend alone removed most of the delay. This experiment cannot separate the remaining costs of Wasm, the Lean runtime, compilation, the integer algorithms and the browser. Portable GMP still uses variable-time operations here. The numbers describe one run on a development machine. The classic TypeScript sealer took 0.35–0.36 s in Chromium and 0.27–0.33 s in WebKit over three trials. That path already had a checked configuration. The Lean operation rechecks the pin and configuration. Neither sealing measurement includes the separate local self-check.

The [streaming benchmark](../wasm/benchmark-recount.md) read the 86,276-byte example in eleven chunks in Chromium 158 and WebKit 27.2. Both returned the native verdict and reached 9,043,968 bytes of Wasm linear memory. The separate cancellation trial stopped after one acknowledged chunk and called worker termination once. That measures host behavior. It cannot establish when the operating system reclaimed memory or the cost of a larger record.

### Where the time goes

Before joint exponentiation, [the developer profiler](../wasm/README.md#profile-the-core-locally) counted 82 modular powers for sealing, 101 for checking the same two-contest ballot and 373 for recounting the example without a receipt. In two Node WASI runs these took 98–99% of core time in every case. The first two workers each validated the same public election again, taking about one fifth of their core time, mostly in those powers. Preserve the independent check of the actual ballot. Evaluate sharing only a validated immutable election bound to its pin, with no marks, draws or openings retained.

The portable runtime profiler separates multiplication from long division. On the M5 Max with Node 24.24.0 after joint exponentiation and before optimizing reduction, division consumed 2.07 of 2.63 core seconds sealing, 1.41 of 1.81 checking, 1.81 of 2.31 challenging and 5.64 of 7.20 recounting. This is an instrumented sample with the fixed developer inputs. It identifies a cost within modular powers, so it overlaps the timings above.

### Sharing squarings in public verification

The portable Wasm build computes `a^v × b^c mod p` in one pass over the public response. It shares squarings and uses a table of 16 products. Lean [proves equality](../SafeVote/Box/Joint.lean) with the original expression. Native and experimental GMP builds keep their own modular powers. The lookup depends on response digits. Use it only to verify public evidence.

With the 86,276-byte example and superseded receipt, two alternating pairs of uninstrumented Node 24.24.0 WASI runs on an M5 Max used **11.89 and 9.86 CPU seconds before, 6.46 and 6.42 after**. Both modules gave the expected verdict and ended at 9,306,112 linear bytes. This covers stream start through finish, excluding initialization. Load varied. The portable module grew from 2,864,990 to 2,870,965 bytes.

The [paired harness](../wasm/compare-recount.md) now measures thread CPU separately from elapsed time. In a separate Node 24.24.0 run on the same machine with the earlier `827fb7a` baseline and the joint product change alone (module hashes starting `a786eeb0` and `ffc01793`), the two pairs used 9.79 and 9.82 thread CPU seconds before, 6.48 and 6.41 after. Both builds also rejected the changed tally. This measures one public example. Scheduling can reverse the elapsed-time ordering under load.

Before the subgroup change and without a receipt, `make wasm-profile` observed 113 single powers and 130 joint products in place of 373 single powers. During sealing, only the six public coefficient checks use the table. Opening a draft adds 14 single powers over checking it, with no extra joint lookups.

### Reducing public products

The [public product implementation](../SafeVote/Box/Joint.lean) estimates a quotient by multiplying the high bits of the product by a fixed reciprocal. It checks the multiple before subtracting and uses an ordinary remainder when the estimate is outside its fast path. Lean proves the correction gives the exact remainder for **every** estimate. The portable verifier uses this shortcut for joint products and fixed public subgroup powers. Its branches depend on public values.

On the developer recount without a receipt, the runtime probes counted 70,256 long divisions after this change, down from 121,316. Multiplications rose from 134,984 to 237,884. Two alternating uninstrumented Node 24.24.0 pairs with the superseded receipt used 6.37 and 7.67 thread CPU seconds before and 5.46 and 5.45 after on the M5 Max. Baseline load varied. Both modules refused the changed tally and matched native Lean on the original record. These samples do not predict phone latency.

In a second run of four alternating pairs the same change reduced thread CPU in every pair, by 9–22%. The machine was under load. The two series together show a consistent direction with a variable effect size.

### Fixed public subgroup checks

For the running group, q is 2²⁵⁶ − 189. A [fixed addition chain](../SafeVote/Box/Joint.lean) computes the q-th power with 255 squarings and 12 other modular products. Lean proves equality to the original power for every base. Only public coefficients, ciphertext components and decryption shares use it in portable Wasm. The native and experimental GMP builds retain their original powers.

The following paired measurements use the superseded receipt, Node 24.24.0 and the same M5 Max. The [harness](../wasm/compare-recount.md) compared modules starting `482e4a1a` and `8af40b59` by SHA-256. Both returned the native verdict, rejected the changed total and ended at 9,306,112 linear bytes.

| Pair | Thread CPU before (s) | After (s) | Elapsed before (s) | After (s) |
| --- | ---: | ---: | ---: | ---: |
| 1 | 6.36 | 4.76 | 7.08 | 5.79 |
| 2 | 6.53 | 4.74 | 7.69 | 5.91 |
| 3 | 6.52 | 4.75 | 9.37 | 9.93 |
| 4 | 6.54 | 4.73 | 13.98 | 5.21 |

Thread CPU fell 25–28%. The host was busy, and elapsed time increased in one pair. In the separate no-receipt profile, 51 standalone powers, 130 joint products and 62 subgroup checks account for the original 373 powers. Long divisions fell to 38,822. CI checks the exact joint and subgroup counts and requires more than two multiplications per division on this fixture. It reports standalone powers and timings without enforcing a speed threshold.

### Combined recount result

Once the other local builds finished, we repeated the paired comparison on a quieter machine. This time we compared the joint-products baseline directly with both changes together. This avoids multiplying speedups from different runs. The same Node 24.24.0 harness used the superseded receipt, verified the original tally against native Lean and required the altered tally to fail.

| Module SHA-256 prefix | Thread CPU seconds, pairs 1–4 | Elapsed seconds, pairs 1–4 |
| --- | --- | --- |
| `d6d918ff` with joint products | 6.411, 6.416, 6.409, 6.416 | 6.412, 6.433, 6.417, 6.421 |
| `8af40b59` with both optimizations | 3.545, 3.559, 3.548, 3.570 | 3.546, 3.571, 3.549, 3.590 |

Thread CPU fell 44–45% for this example. Each run ended at 9,306,112 bytes of Wasm linear memory. Module size increased by 6,258 bytes. These figures exclude startup and cover one synthetic record on one desktop.

### Sealing through the local check

[Paired browser measurements](../wasm/benchmark-seal.md) on an Apple M5 Max used the experimental widening GMP build, two named choices and a blank per contest. Each row is one sample in seconds. Native Lean produced identical ballot bytes. Totals are rounded separately.

| Browser | Contests | Lean seal | Lean check | Lean total | Classic total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Chromium 158 | 5 | 1.95 | 2.28 | 4.23 | 1.87 |
| WebKit 27.2 | 5 | 1.73 | 2.04 | 3.78 | 1.60 |
| Chromium 158 | 16 | 5.09 | 6.05 | 11.14 | 6.02 |
| WebKit 27.2 | 16 | 4.63 | 5.68 | 10.31 | 5.53 |

After the subgroup change, the portable module (`8af40b59`) ran on the same M5 Max under load. Each row again shows one sample in seconds. In all four cases, the unsigned ballot matched native Lean.

| Browser | Contests | Lean seal | Lean check | Lean total | Classic total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Chromium 158 | 5 | 4.20 | 1.88 | 6.09 | 1.27 |
| WebKit 27.2 | 5 | 3.67 | 1.86 | 5.54 | 0.82 |
| Chromium 158 | 16 | 12.37 | 5.35 | 17.72 | 4.01 |
| WebKit 27.2 | 16 | 11.06 | 5.46 | 16.52 | 2.60 |

Two more 16-contest trials per engine on a quieter machine alternated which implementation ran first. Chromium took 17.63 and 17.48 seconds with portable Wasm, and 3.99 and 3.99 with the classic path. WebKit took 15.29 and 15.30 with Wasm, and 2.63 and 2.62 with the classic path. The 16-contest samples exceed the 10-second target even on this laptop. The two tables were measured in different sessions with different loads. Compare backends in alternating runs before attributing differences to the backend.

The running format caps contests at 16. These desktop samples leave the draft’s larger phone workloads untested. Prioritize the modular arithmetic backend and measure verification separately from secret operations.

### Reusing the two public bases

In the running format, every selection uses the same generator and election key. The [experimental Lean sealer](../SafeVote/Box/FixedBase.lean) builds two tables once per ballot. Each table has 128 rows, one per two bits of a 256-bit exponent. Every ordinary scalar reads all rows in order. The [simulated proof identity](../SafeVote/Box/Simulated.lean) uses the known opening to express the other branch in terms of those same two bases. This removes powers of fresh ciphertexts from preparation. The local check still verifies the public ballot independently, without the opening.

These are single uninstrumented runs of the [disposable benchmark](../wasm/README.md#test-the-fixed-base-sealer) on the M5 Max, in seconds. All four unsigned ballots matched native Lean byte for byte. The timings include the unchanged local check. The classic measurements ran in the same benchmark. The earlier portable results above came from separate sessions.

| Browser | Contests | Lean seal | Lean check | Lean total | Classic total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Chromium 158 | 2 | 0.71 | 0.93 | 1.64 | 0.50 |
| WebKit 27.2 | 2 | 0.58 | 0.88 | 1.46 | 0.33 |
| Chromium 158 | 16 | 2.73 | 5.51 | 8.24 | 3.99 |
| WebKit 27.2 | 16 | 2.61 | 5.20 | 7.81 | 2.59 |

The [developer profiler](../wasm/README.md#test-the-fixed-base-sealer) used a different, fixed two-contest fixture with seven selections. At sealing it counted 64 standalone powers and 32,456 long divisions on the baseline, then 4 and 6,389 with the experiment. The independent check stayed at 38 joint products, 20 subgroup checks and 9,638 divisions in both runs.

The long ballot meets the 10-second target in these two desktop samples. Its public check now takes about twice as long as preparation. Repeat on phones and isolate the cost of joint products, subgroup checks and repeated election validation. Preserve the independent check. [Output equality](assurance.md#ballot-preparation) leaves timing leakage unresolved. The selection, reduction and runtime arithmetic can still vary with private values. Keep this experiment out of voter builds.

### Four-way public response check

Each public response has two 256-bit exponents. The [four-way check](../SafeVote/Box/Comb.lean) reads four bits at a time from each, spaced 64 bits apart. A table contains the 16 possible products for one base. This reduces each joint scan to 64 squarings and 128 other modular products, plus table setup. The [subgroup calculation](../SafeVote/Box/Joint.lean) yields the shifted ciphertext bases for four additional products per component. The portable build prepares one election-key table per ballot, shared across all its contests. It discards the table at the end of that ballot. The public ballot check still verifies every proof independently of the secret opening.

[Lean selects the verifier](../SafeVote/Box/Verifier.lean) by target through a kernel-checked equality. The native build keeps the original arithmetic. The [developer profiler](../wasm/README.md#profile-the-core-locally) observes seven public checks but one key table on a two-contest ballot and 21 checks with three tables on the recount. There are no comb checks during private sealing. Repeat the valid and invalid workloads on physical devices.

[Extracting the four public bits](../SafeVote/Box/Comb.lean) by shifts and masks has a separate compiler equality. On the seven-selection fixture, the first comb implementation made 15,401 long divisions during the independent check and 57,093 in the three-ballot recount. With bit extraction and lazy initialization those counts fell to 3,350 and 19,974. No standalone powers run at startup. The first public selection now pays for the shared inverse.

Four [alternating pairs](../wasm/compare-recount.md) compared the prior portable module (`cac0f800`) with the shared-key, shift-and-mask module (`57734883`) on an M5 Max running Node 24.24.0. The synthetic 86,276-byte record with a superseded receipt took 3.53, 3.52, 3.49 and 4.72 thread CPU seconds before and 2.89, 2.89, 2.88 and 3.24 after. The fourth pair ran under heavier load. Each pair used 17–31% less thread CPU. These timings exclude initialization. Wasm linear memory at exit grew by one 64 KiB page to 9,371,648 bytes. Both modules returned the native verdict and refused the altered total.

The following measurements predate that change. The disposable module redirected the generated C call and prepared the key table once per selection. The private sealer is still experimental.

Two alternating trials per size on an Apple M5 Max. Each cell gives the first and second samples in seconds. The fixed-base module used the original public check. The combined module used the four-way check. Both were measured against the classic path in separate runs. Classic times below come from the combined run. Each unsigned ballot matched native Lean.

| Browser | Contests | Fixed-base total | Combined seal | Combined check | Combined total | Classic total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Chromium 158 | 2 | 1.65 / 1.64 | 0.81 / 0.80 | 0.86 / 0.86 | 1.67 / 1.67 | 0.50 / 0.50 |
| Chromium 158 | 16 | 8.04 / 8.05 | 2.82 / 2.82 | 4.36 / 4.36 | 7.18 / 7.17 | 3.96 / 3.96 |
| WebKit 27.2 | 2 | 1.48 / 1.47 | 0.66 / 0.66 | 0.81 / 0.81 | 1.47 / 1.46 | 0.32 / 0.32 |
| WebKit 27.2 | 16 | 7.85 / 7.81 | 2.65 / 2.68 | 4.26 / 4.26 | 6.91 / 6.94 | 2.58 / 2.58 |

The combined samples above ran after other builds and browser checks finished. During concurrent builds and tests the same combined module (`d73eb6c4`) took 7.21 / 7.18 seconds in Chromium and 9.82 / 13.86 in WebKit for 16 contests. Classic WebKit took 4.58 / 4.92 seconds under that load. The slower run missed the 10-second target. These desktop trials establish neither a device budget nor a constant-time guarantee.

The [standalone fixed-base tests](../wasm/benchmark-seal.md#try-the-experimental-fixed-base-build-on-a-device) now exercise the shared key table and the private experiment together. On the same desktop, a single offline run for two and sixteen contests took 1.80 and 6.50 seconds in Chromium, and 1.58 and 6.28 in WebKit. The test intercepted both worker messages to verify the actual embedded module (`c1c2c9a6`). These are smoke-test timings. Repeat uninstrumented on representative phones.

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

A [disposable experiment](../wasm/README.md#test-the-hacl-power-operation)
calls [HACL*'s 4096-bit operation](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/dist/portable-gcc-compatible/Hacl_Bignum4096_32.h)
for standalone powers modulo the group prime. The [adapter](../wasm/benchmark-hacl.c)
checks the base and uses a fixed 256-bit exponent bound. The portable Lean
joint products and subgroup chain still handle public proofs. The two builds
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

With `--hacl-public`, the profiler counted 82 adapter calls for sealing,
101 for checking, 115 for challenge and 362 for recount. Eleven non-group
powers remained on Lean in the recount. The uninstrumented 16-contest
times were 13.405 seconds in Chromium and 7.284 in WebKit. Five contests
took 2.938 and 4.749 seconds respectively. Concurrent builds also slowed
the controls. Repeat in alternating order on an idle device before choosing
between the two experiments.

The upstream constant-time scope covers the exponent in that primitive.
It does not cover conversion from Lean integers, proof construction, the
compiler, the browser or the complete secret path. The C implementation still needs
to be linked to the mathematical model above. Review those boundaries and
repeat on phones before considering deployment. No experimental backend is
included in the voter bundle.

### Paired backend measurements

On 10 December 2026 an Apple M5 Max ran the [paired browser test](../wasm/README.md#compare-hacl-with-the-portable-and-native-builds).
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

The [native experiment](../wasm/test-native-hacl.py) timed whole fixture
programs including startup, checks and refusals. These times cannot be
compared to one browser ballot. Each row gives the median of four pairs.
Each word width had its own control run. The test checks nonzero dispatch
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

## Conditions for switching the default

Exact TypeScript speed parity is not a release requirement. Decide separately for public recounting and private sealing. For sealing, measure through the self-check against the [draft device budgets](spec/06-ballot.md#69-bounds-on-the-voters-device) of 4 seconds for the typical reference ballot and 10 seconds for the longest. Two contests on a laptop cannot establish either target. For recounting, set and test budgets per record size, including time to first progress, cancellation and peak memory, before switching.

1. Compare exact outputs against native Lean for valid records, every receipt outcome, malformed framing, size boundaries, wrong pins, substituted ballots and altered totals. Compare deterministic unsigned bytes and challenge openings, then check the resulting signed envelope through admission and recount. Exercise failure, cancellation, repeated calls and parallel requests in Chromium and WebKit, offline and served.
2. Measure compressed download, initialization, peak memory, progress, sealing and recount latency on physical phones and larger elections. Demonstrate a bounded streaming path. Record the target, workload and regression budget before making a performance exception.
3. Audit the runtime, integer backend, worker imports, entropy and key boundary. Require a reviewed constant-time backend for secret operations on each target. Equivalence and speed tests cannot establish timing safety. Worker termination limits lifetime and cannot guarantee erasure of all copies.
4. Pin and reproduce the released artifact, verify its integrity and exercise the supported browser security policies. Switch one operation at a time, then remove the corresponding production TypeScript implementation. Keep independent conformance data. Any exception must document measured evidence, scope, owner and a condition for retirement.

The Lean kernel checks specific statements about definitions under their stated assumptions. It does not verify the compiler, Wasm runtime, host, entropy source or device. See [assurance](assurance.md) and [remaining work](open-work.md#first-priority--one-lean-core).
