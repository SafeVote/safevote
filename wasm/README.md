# SafeVote in WebAssembly

SafeVote runs two Lean modules in the browser. [`draft.wasm`](#private-format-2-review) prepares a private test ballot. [`format2.wasm`](#use-the-experimental-format-2-verifier) checks the public record, recounts the election and can compare a private saved submission with one or two witnessed histories. The TypeScript adapters pass requests and replies between the page and the workers. Lean applies the election rules. Both modules use [32-bit HACL* arithmetic](../docs/shared-core.md#fixed-width-powers) for powers modulo the fixed 4096-bit group prime. The build selects the arithmetic. A failed operation stops without switching implementations.

## Try it

Run `make dev` for a temporary election or `make receipt` to build [the offline receipt checker](../ui/receipt/README.md). The rehearsal bundles both modules and their workers in one script. The offline checker needs only the public verifier. If a worker cannot start, the operation fails.

| Goal | Command |
| --- | --- |
| Build both Format 2 modules with HACL* | `make wasm` |
| Build the [four web interfaces](../docs/development.md#pick-a-starting-point) | `make web` |
| Check both modules, the receipt checker and the rehearsal in Chromium and WebKit | `make wasm-test` |
| [Compare HACL* and portable arithmetic](#test-the-hacl-power-operation) in both browsers | `make wasm-hacl` |
| [Profile a signed recount](#profile-the-signed-recount-locally) in Node | `make wasm-profile` |

Run [the edited-record tests](../tests/fuzz/README.md) for a longer comparison of signed tallies. For browser tests, set `CHROMIUM` to a Chromium-family executable and run `make browser-engines` once for WebKit. The tests check agreement with native Lean, refusal cases and cancellation. The public worker processes one request at a time and can serve multiple requests per session. Served scripts cover embedded modules with integrity checks. Authenticate local files separately.

For measurements on a phone, use the [private draft](#time-a-private-test-ballot-on-a-phone) or [signed tally](#test-a-signed-tally-on-a-phone) page.

## Incremental builds

Lake emits C and the WASI SDK compiles it with the Lean runtime and single-threaded shims. The two modules build in sequence because they share a compiler cache. Each has its own Lean entry point and C adapter. After a successful build, `make -n -W wasm/draft.c wasm` should show only the draft command. Changes to shared arithmetic rebuild both modules.

## Private Format 2 review

Use `make wasm-draft-test` for a separate synthetic ballot session. This
builds `build/wasm/draft.wasm` and exercises it in offline Chromium and
WebKit. The draft operations are present, refresh, reissue check, begin,
select, finish and cancel. The public Format 2 verifier runs separately.

Call [presentDraft](draft-worker.ts) with the trusted binary, bundled
worker source and `{pin, code, handle, credential, evidence}`. It opens
a separate worker and closes it on every outcome. Success returns
`{ok:true,presentation}` with [UTF-8 ballot JSON](../docs/spec/private-choices.md#ballot-presentation).
The wrapper checks the version and mode. A presentation for a platform
credential also includes `signer: "webauthn-es256"` and `credentialId`, the
hex digest of the credential body. Hybrid presentations omit these fields.
Keep this voter-specific view on the device. The authenticator’s `rawId`
stays in the private assignment. The host is responsible for safe rendering. Begin independently verifies the evidence again.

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
the same trusted worker source and module, the original five fields, `seed`,
the exact `presentation` bytes and `selections` in display order.
[Lean checks the presentation and constructs the choice packet](../docs/spec/private-choices.md#interactive-selection).
A secure browser context with WebCrypto in blob workers is required.
The result has the same lifetime and review operations as `beginDraft`.

[beginDraft](draft-worker.ts) takes trusted module bytes, trusted bundled
[draft-thread.ts](draft-thread.ts) source, input buffers and optional
`{signal, timeoutMs}`. Supply independent 32-byte pins, handle, credential,
fresh 32-byte seed, [named choices](../docs/spec/private-choices.md) and a
pre-close SVA1 packet. Each call owns a new single-threaded worker.
The default 120-second deadline applies per worker operation. The hosted
voter also sets a separate two-minute deadline for the pre-sign decision. Always cancel or abort when leaving review.

A successful review exposes `tracker`, `signingInput`, `finish`, `challenge`
and `cancel`. For a [draft check](../docs/spec/11-cast-as-intended.md),
cancel the original review, recompute in a fresh worker and call
`challenge(originalStatement, originalTracker)` on the second review.
Lean consumes that review on a match or a mismatch. For signing, use a
fresh, unchallenged ballot. A hybrid device signs the full `signingInput`
under `sv2/mldsa65-p384/ballot-header`. A platform key uses the 32-byte
`tracker` as its WebAuthn challenge for `vote.example.test`. Call
`finish({pin, code, evidence, signature})` once with the current prefix.
Pass the 3,405-byte hybrid signature or the encoded WebAuthn assertion.
The bridge accepts up to 4,213 bytes and Lean verifies the credential’s
signing procedure. [Signing response format](../docs/spec/private-choices.md#session)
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

### Private draft cleanup

The browser and [Node terminal](../scripts/dev/holder-draft.ts) use the
same [host bridge](draft-worker.ts). It copies inputs synchronously and
transfers those copies to a fresh worker. It clears copies left behind if
validation, startup or transfer fails, and discards malformed or late
replies. If the host cannot allocate the reply copy, it rejects the request,
stops the worker and clears the received bytes. Callers own their original
buffers and successful results, including
the tracker and signing input returned by a direct review.

The practice page, voter site and Node voter terminal [check each fresh
draw](../scripts/dev/draft-seed.ts) before posting a selection. They keep
only the previous seed’s SHA-256 digest in memory between draws. An
immediate repeat stops preparation before a worker or signer receives
the draft, even after an edit or cancellation. This check cannot detect
longer cycles, predictable output or repeats across pages or processes.
Direct callers of `beginDraft` and `beginSelection` supply their own seeds
and remain responsible for freshness. Fixed test vectors still work.

The shared [ballot helper](../scripts/dev/ballot.ts) clears the terminal’s
seed, credential, handle and presentation copies when selection is posted.
For the hosted voter, a private copy of these inputs stays in the client
through the decision. It is cleared before signing, on posting to the second
worker, or on cancellation, failure or timeout.
The signer callback receives the signing input and its own 32-byte copy
of the tracker. The helper clears that copy on cancellation or when the
callback settles. It clears the signing input on settlement. The signer
owns its returned signature or assertion.

The [worker](draft-thread.ts) clears the transferred private fields and
Wasm argument buffers after each call. Only a well-framed `SVP1` review
keeps the instance for finish, challenge or cancel. On retirement the worker overwrites
the entire current linear memory, including pages added during the call.

**Cleanup is best effort.** An abort, timeout or page exit can terminate
the worker before cleanup runs. Memory unavailable after failed instantiation,
immutable strings, engine or OS copies and copies kept by a signer are outside
its reach. This test module offers no secure erasure or timing guarantee.

`make wasm-draft-test` runs three checks.

- [Host faults](../tests/test_draft_host.ts) cover failed transfers, late
  replies, abort races and caller ownership.
- [Memory inspection](../tests/test_draft_memory.ts) checks each visible
  page after completion, cancellation, refusal and injected faults including
  a trap after memory growth. It calls the worker’s disposal hook directly
  during a real review, checks the pages before a late signed finish, then
  checks that the finish fails and the caller’s review bytes survive. This
  check depends on the hook running. Forced termination can preempt it.
- [Browser tests](test-draft.ts) compare the tracker, signing bytes and
  candidate with an independently signed fixture. They exercise invalid
  prefixes and signatures, concurrent calls, lifecycle events and lost replies
  on both finish and cancel.

`make holder-test` also runs the [Node worker journey](../tests/test_holder_draft.ts),
including cancellation while a signature is in flight.

### Private draft memory budget

The [linked-image check](check-draft-routing.py) reads the stripped HACL*
`draft.wasm` and its digest-bound link map. The artifact declares one unshared
32-bit linear memory, maximum 4,096 pages (256 MiB). The descending stack
starts at 8 MiB, with static data above it. At most 248 MiB remain for **all**
static data, the allocator and its metadata, staged arguments, Lean objects,
the review token and results together. This ceiling does not guarantee that an
allocation will succeed. The compiled private Montgomery initializer requests
512 + 512 + 16 bytes. The link check inspects all three allocator call sites. A
[separate HACL* probe](test-hacl-alloc.c) checks the same sizes at runtime
and verifies that a subsequent power, multiplication and reduction make no
more HACL* heap requests. Its context survives between calls in the same module. The
1,040 bytes are inside the linear-memory budget. The measured HACL* stack
write depths are 14,848, 2,048 and 5,120 bytes for those three calls.

The table gives the maximum field payload copied into Wasm for **one call** of
the [host bridge](draft-worker.ts). Each successful copy has one transferable
JS buffer and, while the C adapter is copying, one Wasm argument buffer and
one Lean byte array. The two Wasm copies share the linear-memory ceiling.
Empty fields request a one-byte argument allocation. A fresh worker also takes
one transferable module buffer of up to 16 MiB.

| Operation | Maximum field payload staged together | Other transferred input |
| --- | --- | --- |
| Present | 17 MiB + 96 bytes | Module |
| Refresh | 33 MiB + 96 bytes | Module |
| Reissue | 34 MiB + 96 bytes | Module |
| Begin | 17 MiB + 160 KiB + 128 bytes | Module |
| Select | 17 MiB + 160 KiB + 128 bytes | Module and up to 16 MiB of presentation bytes for WebCrypto |
| Finish | 16 MiB + 4,213 + 64 bytes | None |
| Cancel | 0 | None |

The worker copies a reply of at most 16 MiB out of linear memory and transfers
it. The receiver makes one owned copy before clearing the transferred bytes.
For a review it then separates the tracker and signing input, whose total length
is at most 1 MiB + 32 bytes. Independent workers each have their own envelope.
JS object and string representations (including selection JSON and presentation
decoding), browser compiler and WebCrypto copies, WASI/engine overhead, caller
buffers and process RSS require separate accounting.

`node tests/test_draft_memory.ts` runs in `make wasm-test`. On Node 24.24.0,
for module SHA-256 `1bac5bf0e8452650b1d4e4070aa226c003d47fbec38be536ad88d8a7310ec113`,
the signed two-choice begin/finish reached 10,354,688 bytes of linear capacity
from 8,716,288 initial bytes, with 307,822 staged bytes at peak. The deepest
observed changed stack byte was 19,504 bytes below the stack top. The largest
reissue field shape staged 35,651,680 bytes, reached 80,216,064 linear bytes
and refused the synthetic malformed histories. A separate run held real 16 MiB
allocator blocks until another would not fit. The worker then refused the job,
freed its earlier arguments and cleared all its linear pages. Reports contain
only byte counts and operation names.

Those workload samples measure allocated pages and bytes *written* in the
canaried stack range. They do not measure live heap, unwritten stack
reservations, engine call stacks or all valid election shapes. Process-wide
bounds for arbitrarily many workers, shared-memory or memory64 builds, native
SDKs and devices with insufficient memory are outside this budget.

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
The single-build page also records one `linearBytes` entry per completed
trial. Each entry gives the initial Wasm memory capacity and its size in
bytes after display, preparation and completion. `highWater` is the larger
capacity reached by either worker. Wasm linear memory can grow even after
the program frees allocations. Use platform tools for live allocations,
browser memory and memory retained after cancellation. The paired page
keeps its original timing report and worker.

`make wasm-draft-device-test` runs [offline tests](test-draft-device.ts)
at 320 CSS pixels in both desktop engines. They check cancellation,
retry, clearing on page exit, freeze and worker failure, and the absence of calls
to storage or camera APIs. One run sends a test signal at the call to
`draft_finish` after filling Wasm memory. The test clicks Cancel, checks
that the page clears and the host requests termination, then finishes the
same ballot with two fresh workers. The reported interval ends when
`terminate()` returns. Actual shutdown, erasure and phone timing require
separate measurements.

### Compare draft arithmetic on a phone

Run `make wasm-draft-device-pair` and copy `build/device/draft-pair.html`
to the [test device](../docs/native-arithmetic.md). The file contains the
installed HACL* draft worker, a portable build of the same Lean code and
one signed test ballot. It runs offline. The voting app keeps its usual
single worker build.

Choose **Run 2 pairs** for a quick check or **Run 4 pairs** to collect
eight trials. Each pair reverses the previous order. Each trial starts
fresh workers and checks the presentation, signing request, tracker and
completed ballot against the same fixture. Cancel discards partial results.
After a complete match, open **Test details**, choose **Select report**
and copy the JSON. Save the phone model, OS and thermal conditions separately.

The `safevote-draft-pairs-v1` report includes the two module hashes, fixture
hash, browser product and version when recognized, order, individual times
and medians. Display, prepare, finish and total are in milliseconds. The
fixture supplies the signature. Measure phone signing, app startup and peak
memory separately. `make wasm-draft-device-pair-test` checks the page in
Chromium and WebKit.

Save the copied text as `copied.json`. On the build machine, check it
against the exact page you sent to the phone.

```sh
node wasm/check-draft-pairs.ts build/device/draft-pair.html < copied.json
```

The [checker](check-draft-pairs.ts) reads the page as data, hashes both
embedded modules, compares the fixture to the repository and recomputes
the order and medians. Keep the original JSON format or compact JSON,
up to 16 KiB. This checks internal consistency. Device identity, browser
version and timing remain self-reported.

For the isolated cost of [mapping option names](../docs/benchmark.md#replay-the-mapping-benchmark-in-wasm),
run `python3 -IB wasm/build.py --benchmark-choices --fetch`.
Set `SV_CHOICE_FACTORS=1` to time selection counts and identifier widths
or `SV_CHOICE_ALLOCATIONS=1` to [count allocation requests](../docs/benchmark.md#count-allocation-requests-in-wasm).
CI sets `SV_CHECK_CHOICE_FACTORS=1` to run all three cases from one set
of compiled objects. Only the last link wraps the allocator.

## Build

From the repository root, use Python 3.9 or later, Git, and the [pinned Lean toolchain](../lean-toolchain) with `lean` and `lake` on PATH. A first download also uses curl and tar. Run

```sh
python3 wasm/build.py --fetch --format2
python3 wasm/build.py --fetch --draft
```

The script fetches the pinned Lean and Lean VIR revisions and checks the SHA-256 digests of the [host SDK, shared WASI sysroot and HACL* source archive](#pinned-inputs-and-attribution) before unpacking them. Supported download hosts are arm64 and x86_64 on macOS and Linux. It keeps the dependencies in `build/wasm-deps/`. Subsequent builds can use the local inputs directly.

```sh
python3 wasm/build.py --format2
python3 wasm/build.py --draft
```

For an existing installation, set `LEAN4_SRC` and `LEAN_VIR_SRC` to clean source checkouts at the revisions below and `WASI_SDK_PATH` to the unpacked SDK directory. The build trusts a local SDK after checking its version file. It checks the SDK archive digest only on downloads.

Set `WASI_SYSROOT_ARCHIVE` to the compressed `wasi-sysroot-33.0+m.tar.gz` and `HACL` to the compressed HACL* source archive to use local copies. The builder checks both archive digests before extraction. The [offline release kit](../docs/release-kit.md#browser-arithmetic) supplies both paths. `WASM_JOBS` controls parallel compilation, defaulting to the smaller of ten or the host CPU count.

These commands produce `build/wasm/format2.wasm` and `build/wasm/draft.wasm` with license files beside them. Without a module flag, `python3 wasm/build.py` defaults to the HACL* public verifier (`--format2`). The script prints the SHA-256 of each result. To compare builds, run the build twice from clean checkouts at the same SafeVote commit with the same toolchain and compare the reported digests. Files are compiled into a fresh temporary directory each time. A failed compile or link leaves the previous binary in place.

To inspect the symbols in an installed module, keep the map from its link.
This example selects the map by the SHA-256 of the installed draft.

```sh
python3 wasm/build.py --draft --keep-link-map
python3 -IB wasm/check-draft-routing.py
digest=$(shasum -a 256 build/wasm/draft.wasm | cut -d ' ' -f 1)
grep '__wrap_lean_nat_powmod' "build/wasm-maps/draft.wasm.$digest.map"
```

Use `--format2` and `format2.wasm` for the verifier. Recompute the digest
after every rebuild. If that file is missing, no map was saved for those
bytes. An interrupted build can leave a map for a different binary. Maps
may contain local paths and stay outside the shipped files. Delete
`build/wasm-maps/` when finished. Run `python3 -IB tests/test_wasm_link_map.py`
to check interrupted installs without compiling a reactor.

The [linker checks](build.py) inspect the live symbols after garbage
collection. Both installed reactors wrap `lean_nat_powmod`. Only the
installed draft also wraps [`Scalar256.power` and `powerProduct`](../SafeVote/Profile/ScalarPower.lean).
Both functions stay out of line and borrow all their inputs. The
[adapter](benchmark-hacl.c) reads each exponent directly from 32 bytes
and reduces each product modulo `p` before returning it to Lean. This
covers the second ciphertext component and both commitment elements at
every proof branch. For each call, the linker map must show only the wrapper
in the installed draft and only the Lean definition in the portable
draft. The public verifier must omit both pairs.

The [compiler measurement](../docs/measurements/arithmetic-a927f2cb/README.md) follows the 41 checked callers through 279 directly reachable Wasm functions. It records Liftoff and TurboFan sizes and the offset and type of each indirect call. The [kernel trace](../docs/measurements/arithmetic-a927f2cb/kernel.md) explains why a size check keeps 14 libc calls out of fixed-width arithmetic.

Before installing an HACL* draft, the [routing check](check-draft-routing.py)
matches all body ranges to the fresh linker map. It disassembles the
stripped module with the pinned SDK and checks the direct calls in 41
functions. These cover column and aggregate ciphertexts, both commitment
products, the two masked scans, scalar multiplication and HACL*’s
256-bit exponent argument. The check rejects indirect calls in all 41
bodies. It compares the set of direct targets in the exponent loop and
two recursive multiplication helpers, and the ordered calls elsewhere.
Only generated Lean callers can omit listed runtime calls from this
comparison. The standalone command above repeats that
check using the retained map and honors `WASI_SDK_PATH`. The draft map
header binds the SHA-256 digests of the stripped module and the original
map. Rebuild older maps with `--draft --keep-link-map`. These digests
detect mismatched copies. Only use a map from a trusted build.

For scalar selection the check matches the comparison operands, the
closure that captures the resulting bit and the complete byte-mask
instructions. It resolves the slot stored in that closure against the
module’s initial function table. It does not follow the Lean runtime’s
dynamic dispatch, establish execution counts or inspect machine code
generated by a browser.

The routing check also matches the optimized Wasm instructions that clear
the adapter’s own stack buffers on normal return. It checks the eight
zero stores to each 32-byte exponent, the loops over both 512-byte factors
after multiplication and the 1,024-byte product after reduction, and the
base and result loops in `take_result`. A different compiler layout requires
review. This check covers specific instruction sequences, without proving
that all paths reach them or that a trap runs cleanup.

After each private power, multiplication and reduction, the Wasm adapter
[clears a fresh 16 KiB frame](hacl-scratch.h) immediately below its stack
pointer. It checks the linker’s stack bounds before writing. The audit
matches the complete helper, including the bounds checks, `memory.fill`
and stack restoration. It also checks the pinned arithmetic frame sizes
and stack accesses. The largest fixed frame is 14,336 bytes for the power,
with another 512 bytes during reduction. Karatsuba recurses without moving
the linear stack pointer. Its square leaf also has a variable-size temporary.

The [disposable probe](test-hacl-alloc.ts) fills a test stack twice with
different bytes. Before cleanup it observes writes reaching 14,848 bytes
for a power, 2,048 for a multiplication and 5,120 for a reduction. After
cleanup it checks the entire 16 KiB and unchanged guard regions on both
sides. A short stack must trap. Only that probe exports the stack pointer.
These checks cover the pinned layout and exercised paths.

### Worker cleanup after a synchronous trap

Run `make wasm-hacl-retirement-test` with the pinned WASI SDK and Playwright
Chromium and WebKit installed. The same tests run in `make wasm-hacl`.
Both modules are disposable. The ballot worker ships without the probes.

The [test adapter](test-hacl-retirement.ts) connects HACL* arithmetic and its
Wasm memory to [the worker’s cleanup code](draft-thread.ts). A fresh worker
runs each case. The first module tests normal return and a trap after the
kernel returns, before the ordinary scratch wipe. A [second build](test-hacl-interrupt.py)
inserts a trap inside power, multiplication and reduction. Each marker
identifies the exact operation that was interrupted. A normal run with
those traps disarmed checks the same instrumented code.

| macOS 27.2.1 arm64 | Cases | Bytes checked per case | Bytes remaining nonzero | Reply bytes, normal / trap |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159.0.8154.6 | 3 operations × 4 paths | 196,608 | 0 | 1 / 0 |
| WebKit 27.2 | 3 operations × 4 paths | 196,608 | 0 | 1 / 0 |

Both engines detected an omitted retirement wipe at both trap points.
Two fresh builds reproduced both module digests. See the
[measurements and exact interruption points](../docs/measurements/arithmetic-a927f2cb/retirement.md).

Cleanup requires JavaScript to regain control. Hard termination can prevent
it. The [private arithmetic review](../docs/measurements/arithmetic-a927f2cb/README.md)
tracks engine registers, spills, other copies and physical devices separately.

`make wasm-draft-device-test` also exercises the installed draft module in
both desktop engines. The [memory check](test-draft-retained-memory.ts)
follows a synthetic seed across review and signing. It checks that the
exact pattern is present on entry and gone when review appears, and that
all accessible linear memory is zero before the worker posts the final
response. It cannot detect partial or transformed copies.

Both draft builds use the same [proof assembly](../docs/assurance.md#integer-contest-proofs).
They derive a candidate pair at every public branch and scan all pairs
twice, masking in the honest commitment inputs and then the final response.
The SHA-256 transcript challenge stays in a 32-byte scalar. This schedule
alone gives no timing guarantee for the [complete draft](../docs/shared-core.md#private-draft-powers).

The generated Lean C files use `LEAN_EMSCRIPTEN` solely for the pinned
header’s wasm32 scalar layout. The runtime and link target remain WASI.
[The layout guard](lean-layout.h) fails compilation if eight bytes would
occupy only one four-byte slot. Rebuild both experimental modules after
updating from an older checkout. Signed checkpoint tests exercise SHA-512
and Keccak constants that the original Merkle-only tests did not cover.

### Compare a fresh HACL* extraction

The browser build takes C from the pinned archive. To check a regenerated
distribution, use a fresh **x86_64 Linux** builder with Nix and flakes.
The [preparation and comparison tool](check-hacl-extraction.py) works
offline with the cached HACL* archive or `HACL` set to its path. The
middle step can fetch a substantial F*, KaRaMeL and Vale toolchain.

```sh
work=$(mktemp -d)
python3 -IB wasm/check-hacl-extraction.py --prepare "$work/source"
nix build --no-update-lock-file --no-write-lock-file --out-link "$work/result" \
  "path:$work/source#hacl.passthru.build-products"
python3 -IB wasm/check-hacl-extraction.py --compare "$work/result/dist.tar.gz"
```

Preparation verifies the archive digest and writes a new source tree with
the original lockfile, hints, directory layout and distribution templates.
It omits generated files under `dist/`. Use the upstream
[normal build](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/.nix/hacl.nix),
with proof admission disabled. Retain the source digest, Nix derivation,
build logs and result. Check that the HACL* derivation actually ran before
claiming a local extraction.

Comparison checks the exact set and bytes of 85 C files and 154 headers
recursively under `dist/portable-gcc-compatible` and `dist/karamel`, plus
`dist/LICENSE.txt`. It ignores tar metadata, assembly, build scripts and
version text. A matching archive alone cannot establish its origin or that
the proofs ran. Run `python3 -IB tests/test_hacl_extraction.py` for the
offline comparator controls.

The [upstream Nix run for this pin](https://github.com/hacl-star/hacl-star/actions/runs/40916152407)
published [artifact 12916476260](https://github.com/hacl-star/hacl-star/actions/runs/40916152407/artifacts/12916476260).
All 240 files matched. The Actions ZIP had SHA-256
`520f5008721c539e99ba20b0b6b07e64faf888f09c74ad993719df734786e08a`
and the enclosed `dist.tar.gz` had SHA-256
`938a02c635ca837e9019e01ac828867647992bf387f4607d1198eeaed6213bd3`.
This checks an upstream product. Independent extraction remains open.

## Use the experimental format 2 verifier

Run `python3 wasm/build.py --fetch --format2` to create `build/wasm/format2.wasm`. Most operations use public evidence. The [interrupted submission check](#check-an-interrupted-submission) also reads sensitive ballot data. The vector readers run in their own test module.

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
2³²−1 roll rows, zero write-in bytes and 16,640 derivations. Definition amendments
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

### Check witnessed opening evidence

Call `await verifier.verifyOpening("test", pin, code, packet)` with the
independent definition pin and election code. The [SVO1 packet](../docs/spec/opening-wire.md)
contains a witnessed SVA1 history and the opening statements in log order.
Both browser clients accept up to 16 MiB and return owned UTF-8 bytes.
Handle `refuse <code>` before parsing JSON.

A verified report identifies the checkpoint by root and size. It lists
the guardians whose readiness statements were checked, their threshold
and whether they reached quorum. Each zero report gives its log position
and the size of the history it covers. A valid packet can contain no
readiness statements or only some of them. Even a full quorum does not
authorize opening the poll.

### Audit every admission

Call `await verifier.verifyAdmissions("test", pin, code, bytes)` with
the original locked pins and the [SVA1 packet](../docs/spec/admission-wire.md)
for a pre-close checkpoint. The result contains owned UTF-8 bytes with
either a JSON report or `refuse <code>`. The [offline test](test-admissions.ts)
compares the direct and worker APIs against native Lean. It includes
signed ballot histories with a retired credential and an incorrect state.
Each reported ballot was admitted at its own position. Later eligibility
and revision selection require a separate canvass.

### Check an interrupted submission

After a lost reply, create a dedicated worker and call
`await verifier.checkPending("test", pin, code, input)` with the
[saved candidate and current witnessed history](../docs/spec/submission-wire.md#check-an-interrupted-submission).
Keep the saved tracker and signed ballot on the device. Close the worker
afterward and clear the caller’s temporary input. The bridge clears its
input buffers but cannot guarantee erasure of every browser or runtime copy.

Handle a UTF-8 `refuse <code>` reply before parsing JSON. On success the
ordinary report contains `position`, `revision`, `size`, `root`, `status` and `resolution`.
The saved position can be `pending` (the history ends just before it),
`exact` (the signed submission matches there) or `occupied` (something
else took it).

The verifier checks the whole history for the tracker (`seen`), then a
different ballot using the same voter’s revision (`displaced`), then a
different current credential for that voter (`changed`). Otherwise it
returns `unresolved`. An `occupied` position can have any of these four
results. For example, the tracker may appear one entry later.

To issue a receipt, pass the expected revision and the evidence source
with the [tagged request](../docs/spec/submission-wire.md#check-an-interrupted-submission).
Lean adds a `confirmed` boolean. An immediate cast response must end at
the matching append. A separately retrieved service history may include
later entries. Keep the packet until Lean confirms the receipt. The check sends no ballot and establishes
neither freshness nor final counting. The [offline test](test-pending.ts)
compares direct and worker replies for the same [35 cases](../tests/pending-fixture.ts)
as the native clients, including 26 reports and nine refusals.

### Authenticate an observer’s copy

To obtain a code from an election office, follow the separate
[approval check](../docs/clients.md#check-an-election-office-approval).
Both the direct client and worker run it in Lean.

For the two test-mode checks on the signed observer file, supply the
definition pin and election code as separate 32-byte arrays. For `input`,
prepend the **32 raw bytes of the independently trusted observer code** to the
complete [SVJ1 bundle](../docs/spec/observer-history.md). Keep the saved
ballot and tracker out of both requests.

- To authenticate a historical copy, call
  `await verifier.verifyObserverHistory("test", pin, code, input)`.
  Success returns `{"check":"authenticated"}`.
- To authenticate the copy and [check its signed times](../docs/spec/observer-history.md#check-recency),
  prepend the current POSIX time, maximum age and permitted clock lead to
  `input`, in that order. Encode each value in seconds as an unsigned
  64-bit big-endian integer.
  The [packet helper](../clients/typescript/observer-input.ts) builds this
  request. The voter page uses the following window.

```ts
const packet = observerRecencyPacket(Math.floor(Date.now() / 1000), 86400, 300, input);
const reply = await verifier.assessObserverHistory("test", pin, code, packet);
```

The worker resolves to owned UTF-8 bytes. The direct client returns the
same bytes synchronously. A timed reply of `{"check":"recent"}` means both
the collection time and a witness quorum fall inside the window. A reply of
`{"check":"outside-window"}` still authenticates the copy. Compare the
enclosed SVA1 from that same snapshot in either case. A time check cannot
rule out a newer history or resolve a conflict. On `refuse <code>` or a
worker error, keep the saved ballot and the first finding.

### Compare two witnessed histories

Use a dedicated worker and call
`await verifier.checkPendingPair("test", pin, code, input)`. The direct
adapter has the same method. Keep both checks local. The
[paired input](../docs/spec/submission-wire.md#compare-two-histories-after-an-interrupted-submission)
uses the same saved position, root, tracker and framed SVB1 as
`checkPending`, followed by a framed first SVA1 and the second SVA1
through EOF. Each packet allows 16 MiB. Budget for up to 50,331,724
input bytes plus the separate pins, worker copies and both replays.
Close the worker and clear temporary input buffers after use.

Keep the original finding and saved ballot if either history fails to
verify or the worker stops. A successful reply contains both full reports
in `first` and `second`. Check for `refuse <code>` before parsing the UTF-8
bytes as JSON. The reply limit is 640 bytes.

A `relation` of `fork` gives the earliest differing entry in
`firstDifference`, even when both histories contain the same tracker.
Otherwise `firstDifference` is `null` and the ordered entries are identical
(`same`) or one list is a strict prefix (`first-shorter` or `second-shorter`).
The worker cannot establish independent sources, freshness or permission
to submit another ballot. The [offline tests](test-pending.ts) compare
direct and worker replies on signed pairs, including a renewed witness,
a new signature with the same tracker and a fork after an exact match.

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

### Recount a signed open election

Call `await verifier.verifyOpenTally("test", definitionPin, electionCode, packet)`
with an [SVU1 record](../docs/spec/file-exports.md#svu1-transport) and two
independent 32-byte pins. The direct adapter takes the same arguments.
The [Lean verifier](../SafeVote/Format2/OpenTallyReport.lean) authenticates
both counts. The report lists the open contests, their column totals and
write-ins. Check the returned UTF-8 bytes for `refuse <code>` before
displaying any result. Keep the independent sum and open records in their
respective formats when choosing a method.

The worker snapshots the packet and pins before returning its promise.
The SVU1 input limit is 82 MiB before adding the pins and the reply limit
is 16 MiB. The [direct test](test-open-tally.ts) exercises the maximum with
a malformed packet. Actual memory use also depends on record contents.
The [browser replay](test-open-browser.ts) checks signed records and refusals
in Chromium and WebKit, reusing the caller’s buffers immediately. The
[case inventory](../docs/spec/wire-client-matrix.md#open-count-replay) records
the expected outcomes. Run both tests with `make wasm-test`.

### Check a receipt against an open count

Use `await verifier.verifyOpenReceipt("test", definitionPin, electionCode, request)`
on the worker. The direct adapter takes the same arguments. Prefix the
original SVU1 file with the 32 tracker bytes and four-byte big-endian
revision from the saved receipt. Keep this request local. The record
allowance is 82 MiB plus 36 selector bytes. An ordinary or amended
receipt keeps its separate 16 MiB record allowance.

The [Lean reader](../SafeVote/Format2/OpenReceipt.lean) checks the full
recount. The reply contains the status, final checkpoint root and size,
and any unchecked fingerprint names. On a refusal, display the error
and clear the previous result. The [two browser APIs](test-open-receipt.ts)
are checked against the same [nine host cases](../docs/spec/wire-client-matrix.md#open-receipt-replay).
Run `make receipt-test` for the [offline page](../ui/receipt/README.md#try-an-open-count).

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
trial creates a fresh worker. Record both hashes with the browser, device
model, OS, ballot count and several timing samples. `workloadSha256` covers
the 32-byte definition pin followed by the 32-byte election code and the
exact signed SVT1 packet. Compare runs with the same workload hash when
measuring a change of device or module. A new election with the same
turnout can produce a different packet. The page flags steps
over the usual 30 seconds and allows ten minutes per step. Cancel during
each operation and confirm a retry works. The `linearBytes` object gives the
capacity of one Wasm memory after instantiation, startup, tally verification
and optional agreement verification. `highWater` is the largest reading.
Only a complete trial matching every selected native reply produces a
report. Collect peak process memory separately with device tools. The page
keeps results local and discards them on exit.

Run `make wasm-tally-device-test` for [offline checks](test-tally-device.ts)
in Chromium and WebKit at a 320-pixel viewport. They exercise cancellation,
retry, timeouts and unavailable workers. Physical measurements are still
needed.

### Profile receipt verification locally

Run `make wasm-profile-receipt` with the pinned Node version. This builds
the ordinary HACL* verifier, retains its local linker map and profiles the
same stripped module that runs in the browser. Reuse a matching build with
`python3 -IB wasm/profile-receipt.py`. The [map reader](profile-receipt.py)
selects the map by the module’s SHA-256 digest and checks its layout against
every function body. Use trusted build outputs together. A file name alone
cannot authenticate the function labels.

The [driver](profile-receipt.ts) generates 24 signed test ballots, then
checks the latest receipt at ballots 1, 8, 16 and 24. At each size it
checks the first result against the saved ballot and witnessed head.
The sampled replay must return identical bytes. Each reading lists the
45 most frequent frames. Divide a frame’s count by `samples` to get its
share of stacks. Calls can nest, so the percentages overlap. The profiler
runs inside Node and keeps the raw trace in memory. The figures exclude
network and browser startup. [Sample results](../docs/measurements/poll-load.md#profiling-receipts-in-the-installed-verifier).

### Profile the signed recount locally

Run `make wasm-profile` with the pinned Node version. It uses
`python3 wasm/build.py --fetch --profile-tally`. The build preserves function names in a temporary **portable Lean** module,
runs [one public fixture](profile-tally.ts) twice in local V8 and discards
the module. Both replies must match the native CLI byte for byte.
Only the second call is sampled. The report counts a function at most
once per sampled stack, including time in its callees. Percentages
overlap. No remote debugging listener, saved trace, voter input or
production counter is involved. Use the browser benchmark below to time
the installed HACL* verifier. Its arithmetic differs from the profiled module.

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

The disposable encoding module exposes just the two test readers and their runtime support. The build removes it after testing and leaves both installed HACL* modules in place.

## Test the HACL* power operation

The [public product probe](test-hacl.c) compares 17 in-range inputs and
seven ordinary Lean fallbacks against separate powers and reduction.
The [disposable field probe](test-public-field.ts) checks every one of the five
Montgomery operations against a separate JavaScript BigInt calculation. It checks
the 128-word inputs and outputs are reduced, aligned, within linear memory and
disjoint from each other and from the original context. It also checks the
modulus, inverse limb and squared radix in that context. Five deliberate
violations exercise these checks. The finite runs assume the C objects are live
and the compiler and Wasm engine implement the observed calls correctly.
The [allocation probe](test-hacl-alloc.ts) injects failures at each of the
three context allocations for each of the two Wasm field APIs. Each trial
starts a new reactor. Keep the [joint operation](../docs/shared-core.md#public-response-products-in-the-browser)
confined to public proof responses.

The [C adapter](benchmark-hacl.c) calls `to_field`, `one`, `sqr`, `mul` and
`from_field` in the pinned [GenericField32 interface](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/code/bignum/Hacl.GenericField32.fsti#L68-L107).
Its [Montgomery contracts](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/code/bignum/Hacl.Bignum.MontArithmetic.fsti#L180-L344)
supply the numerical assumptions in [Lean](../SafeVote/Profile/JointWords.lean).
Each reactor retains one initialized context with its own modulus and squared
radix. The table, accumulator and temporary limbs live on the C stack for one
product. The source mapping relies on HACL* extraction and the pinned Wasm
build preserving these contracts.

Run `make wasm-hacl` with the [build](#build) and browser prerequisites above. The builder uses `--fetch --hacl-web` to compare the installed HACL* modules with temporary portable Lean builds. The [public](test-format2.ts) and [draft](test-draft.ts) suites run in Chromium and WebKit with both backends. Only the test harness receives the portable binaries over standard input. They never replace the files in `build/wasm/`. Separate probes check [word conversions and bounds](test-hacl.ts) and [allocation failures](test-hacl-alloc.ts).

The [scalar schedule probe](test-scalar-schedule.c) links the unmodified
Lean draft objects into a separate test reactor. It checks each doubling,
mask and addition against the next bit of a known multiplier and verifies
the 32-byte result against independent arithmetic. The 260 cases cover
each individual bit position, zero, the upper bound and alternating bits.
Two controls require a trap on a deliberately wrong first or last bit.
This is a check of operation order. The installed draft carries no probe.

The [direct exponent probe](test-hacl.c) calls the draft wrapper with
synthetic inputs. It compares every byte position and boundary cases
against ordinary Lean, then checks that the borrowed bytes are unchanged.
The raw adapter handles all 256-bit exponents, including `q` and `q + 1`.
Lean enforces the stricter range below `q` for canonical ballot scalars.
The probe requires traps for 31 or 33 bytes and for a base equal to `p`.

The product probe checks the combined result against ordinary Lean
exponentiation, multiplication and remainder.
Cases include zero exponents, both binary marks, a zero factor and
`(p − 1)²` before reduction. It checks that both exponent arrays survive
unchanged and requires traps for a short or long array on either side or
either base equal to `p`. Only the disposable test module exports these probes.

The [paired check](test-hacl-pair.ts) compares each installed module with its portable counterpart in both browsers. It requires distinct module digests and matching export names and kinds. For the public verifier it checks a signed tally and refusal of an altered total. For the private module it checks the signed draft review and completed submission. The full suite uses one pair per browser and operation by default. Matching these fixtures establishes neither general equivalence nor constant-time execution.

Run `make wasm-hacl-pairs` to measure four pairs for each operation in each browser. This shorter command runs the arithmetic probes and signed fixtures. Run `make wasm-hacl` separately for the full browser suites. Set `SV_HACL_PAIRS` to an integer from 1 to 10 to adjust either command. Use an even number so each build runs first equally often. Each trial starts a fresh worker on the same offline page. The JSON output records both module digests, execution order, individual times and medians. The [desktop measurements](../docs/shared-core.md#paired-backend-measurements) include an example.

#### Measure on a dedicated Linux runner

Dispatch **Lean browser core** on `main` with `measure_pairs` selected, or run `gh workflow run wasm.yml --ref main -f measure_pairs=true`. This starts one GitHub-hosted Ubuntu VM for the benchmark. It installs the pinned tools and runs `make wasm-hacl-pairs` sequentially. Chromium and WebKit each run four pairs for the draft, the ordinary signed tally and the mixed-style tally. Each backend runs first twice.

Immediately before each pair the harness reads the guest's per-CPU counters over five seconds. It calls a window quiet when the CPUs together spend at least 95% of ticks idle, every CPU spends at least 80% idle and there are zero stolen ticks. A busy window gets up to two further observations. All windows and timings are retained, including busy and unsupported readings. These counters describe the guest before the pair. Physical host occupancy and load during the timed operation remain unmeasured.

The Actions summary compares median direction against the [loaded Mac runs](../docs/shared-core.md#paired-backend-measurements) and the [mixed-style samples](../docs/measurements/tally-mixed-styles.json) for workloads with four quiet pairs. The `wasm-hacl-pairs-RUN-ATTEMPT` artifact retains the build log and JSON report for 30 days, including the exact commit, browser versions, module and evidence hashes, execution order, timings and CPU windows.

The [December Linux run](../docs/measurements/wasm-pairs-linux-2026-12-11.md) preserves all 24 pairs, the guest CPU observations and both browser versions. HACL* was faster in each pair.

#### Mixed styles and replacement ballots

`SV_HACL_PAIRS=4 make wasm-hacl-pairs` also measures the [signed district election](../tests/districts-fixture.ts) in offline Chromium and WebKit. West casts an initial ballot, replaces its credential and casts again. East casts once, and a third registrant abstains. The two selected ballots contribute to city. Only West's replacement contributes to library.

Each browser checks the same signed SVT1 packet with portable Lean and HACL*. The harness first checks the native verdict against the [expected district totals](../tests/districts-fixture.ts), then compares each worker's full reply with those native bytes. The JSON lines with `"fixture":"districts"` include the packet, report and module digests. Timing starts before worker creation and ends when the verified report returns. See the [desktop samples in both orders](../docs/measurements/tally-mixed-styles.json).

### Compare HACL* with the portable and native builds

To test a fresh, disposable HACL* module on its own, set `HACL` to the path of the [pinned source archive](#pinned-inputs-and-attribution). After installing the browser dependencies and running `make build`, choose either command. These tests leave the installed modules untouched.

```sh
python3 wasm/build.py --benchmark-hacl-format2 "$HACL"
python3 wasm/build.py --benchmark-hacl-draft "$HACL"
```

Run `make native-hacl-test` to compare native Lean with both HACL* word sizes. The [test](test-native-hacl.py) fetches the pinned archive if needed and builds temporary programs. Pull requests and Full CI run this check in the core job. The installed native client library and CLI stay unchanged.

The private native adapter clears a fresh 16 KiB stack array after each
HACL* power, multiplication and reduction returns. The linked routing
checks require those calls in order. The [serial probe](test-hacl-scratch.c)
records the address ranges of the fixed-width module’s 2 KiB Karatsuba work
arrays while they are live. On each of 75 returns it checks that a new
array covers those ranges and reads back zeros after clearing a nonzero
fill. It also checks the adapter’s own buffers across 43 powers and eight
products. Three controls must fail with a shortened product wipe, a
512-byte stack array or a half-cleared array.

This measures overlap in the instrumented builds for both limb widths.
Frame layout can change with the compiler and target. The check does
not cover all nested stack frames, saved registers, spills, Lean copies
or interruption before cleanup.

The mixed draft redirects only `Scalar256.power` and `Scalar256.powerProduct`. It passes each 32-byte exponent directly to the adapter and keeps public verification on Lean and GMP. A [two-option contest](../tests/NativeContest.lean) checks the exact encrypted bytes and call counts for a blank ballot and each valid selection. Marking both options must fail before either callback runs. The second comparison redirects group powers across the draft, tally and signed rehearsal. It checks both receipt dispositions and requires the same refusal after changing the count body. Each run checks dispatch counts, output and exit status against ordinary Lean. Timings include startup and fixture validation.

To repeat the [mixed draft measurements](../docs/shared-core.md#native-drafts-with-fixed-width-scalar-operations), alternate which program runs first across four pairs.

```sh
python3 -B wasm/test-native-hacl.py --fetch --draft-only --bits 64 --trials 4
python3 -B wasm/test-native-hacl.py --fetch --draft-only --bits 32 --trials 4
```

To time both comparisons from a local archive, run the full fixture set.

```sh
python3 -B wasm/test-native-hacl.py "$HACL" --bits 32 --trials 4
python3 -B wasm/test-native-hacl.py "$HACL" --bits 64 --trials 4
```

An untimed native test checks the [ordinary power calls](test-native-routing.c) from `Profile.Crypto` during the two-option contest. A control with the fixed-width callbacks removed must stop before evaluating the first unexpected power. This test does not inspect direct runtime calls in other modules.

For a draft build the [builder](build.py) checks both live caller names in the linker map and reads their direct call targets in the Wasm objects with the pinned SDK’s `llvm-objdump`. It checks the single power and product in `liftedDraw` and both products in `encodeBranch`. A [negative test](../tests/test_wasm_link_map.py) changes only the second product while leaving both wrappers present. Review the object code when changing these Lean functions or the compiler. The check covers these two functions and the selected link mode.

The guardian opening check uses the public cofactor `(p − 1) / q` to map a hash into the group. The adapter accepts that exact value at full width. The probe compares its result with Lean and checks that both neighboring exponents trap. Ballot scalars keep their fixed 256-bit width.

See the [allocation tests and limits of the timing claims](../docs/shared-core.md#hacl-context-and-buffer-review). Use the current Format 2 device tests to assess performance on a target phone.

## Pinned inputs and attribution

- [HACL* source archive](https://codeload.github.com/hacl-star/hacl-star/tar.gz/f557259007db9933442dde10aa995c1b00bd3446) at `f557259007db9933442dde10aa995c1b00bd3446`, SHA-256 `194ea0fe7e79b2a3f385712f9e47258a4a138a3633358a689ce0a52937efd4f4`, supplies the 32-bit modular power, multiplication, reduction and support code. The build retains `HACL-LICENSE` and `KaRaMeL-NOTICE` beside both modules. The [web packager](../scripts/web-notices.ts) checks both notices by digest.
- [Lean 4.36.0](https://github.com/leanprover/lean4/tree/611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9) at `611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9` supplies the compiler, stage0 standard library C and runtime sources. Apache-2.0. The build copies its [license](https://github.com/leanprover/lean4/blob/611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9/LICENSE) and bundled notices.
- [Lean VIR](https://github.com/leanprover/lean-vir/tree/64497b98aaa39378bc581f2f1e87c4412e2d4154/wasm/upstream_shim/runtime) at `64497b98aaa39378bc581f2f1e87c4412e2d4154` supplies only `once.cpp` and `io_stubs.cpp`. Copyright 2026 Lean FRO LLC, Apache-2.0. The build retains its license and [NOTICE](https://github.com/leanprover/lean-vir/blob/64497b98aaa39378bc581f2f1e87c4412e2d4154/NOTICE). Compiler defines redirect the native once functions and a duplicate stderr symbol.
- [WASI SDK 33.0](https://github.com/WebAssembly/wasi-sdk/releases/tag/wasi-sdk-33) at `c10c0507deb3e5aad506f1f9f32084e49a21834b` provides the host Clang compiler. [SDK license](https://github.com/WebAssembly/wasi-sdk/blob/c10c0507deb3e5aad506f1f9f32084e49a21834b/LICENSE) and [LLVM 22.1.0 license](https://github.com/llvm/llvm-project/blob/4434dabb69916856b824f68a64b029c67175e532/llvm/LICENSE.TXT) are Apache-2.0 with LLVM exceptions. [wasi-libc](https://github.com/WebAssembly/wasi-libc/blob/161b3195fc2558d2b1ba3eb9ffae3b2b47407623/LICENSE) lists Apache-2.0 with LLVM exceptions, Apache-2.0, MIT and component-specific notices. Review and retain the applicable libc notices alongside the copied licenses for distribution.
- [wasi-sysroot-33.0+m.tar.gz](https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-33/wasi-sysroot-33.0%2Bm.tar.gz), SHA-256 `063bc1b56582b9923e08ac9b89e58789618d851763f01530b3ff20b9e5df0ca3`, supplies the same target headers and libraries for all hosts. See [why the target libraries are pinned separately](../docs/reproducible-builds.md#browser-target-libraries).
- [lean4-hash](../third_party/README.md#sha-256-used-by-the-executable) at `ab7eda433f0390fde7aa240189761540c9744c79` is vendored under MIT with a local proof split in `Hash.Sha256.Fast.round_abs`. The executable definitions are unchanged. The build copies its license and [SafeVote's MIT license](../LICENSE).
