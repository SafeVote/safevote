# Measure ballot arithmetic on a phone

**You can time the WebAssembly ballot and recount on a phone today.** The
[SwiftUI desk](../ui/swift/VotingDesk.swift) and
[Android desk](../ui/kotlin/src/main/java/org/safevote/desk/VotingDesk.kt)
run the practice ballot in a WebView. Both [Wasm workers](../wasm/build.py)
use 32-bit HACL* for 4096-bit group powers. The Swift and Kotlin bindings
call native Lean separately on desktop hosts. There is no device build
of the native Lean library here yet.

Use only the supplied synthetic samples. Record timings, sizes, software
versions and whether the bytes matched. Keep ballot data, signing inputs,
seeds and memory dumps out of reports.

## Measure the current phone path

From the repository root, with the [Wasm tools](../wasm/README.md#build)
installed, run this in Bash or Zsh. Reuse these files across devices and
trials so the signed elections stay the same.

```sh
git rev-parse HEAD
make wasm-draft-device
make wasm-draft-device-pair
for n in 4 16 64
do
  make wasm-tally-device TALLY_BALLOTS="$n" || exit 1
done
shasum -a 256 build/wasm/{draft,format2}.wasm build/device/{draft,draft-pair,tally-4,tally-16,tally-64}.html
```

Open one file from `build/device/` in a phone browser that runs workers
from local HTML. The [practice app](../ui/README.md#run-the-same-page-in-a-native-shell)
bundles a different page, `build/wasm/draft.html`, without the timing controls.
If the phone only previews local files, use one of these test setups.

- **Android browser.** With one USB test device connected, use
  [ADB reverse forwarding](https://developer.android.com/develop/ui/views/layout/webapps/access-local-server)
  to serve just these files on loopback. Run the following on the host,
  open `http://127.0.0.1:8765/draft.html` on the device, then repeat with
  `draft-pair.html` and each tally filename. Stop the server with Ctrl-C and run
  `adb reverse --remove tcp:8765` when done.

  ```sh
  pages=$(mktemp -d)
  cp build/device/{draft,draft-pair,tally-4,tally-16,tally-64}.html "$pages/"
  adb reverse tcp:8765 tcp:8765
  python3 -m http.server 8765 --bind 127.0.0.1 --directory "$pages"
  ```

- **iPhone WebView.** In a disposable Xcode iOS SwiftUI app target, replace
  the generated app entry point with `ui/swift/VotingDesk.swift`. Add one
  test page as a folder resource preserving the bundle path `web/index.html`.
  Sign for the test phone and run on that device. Replace the resource for
  each workload. Record this as WKWebView. The
  [Swift build script](../scripts/build-swift-desk.sh) targets macOS and
  the iOS simulator only.

Record model, OS, browser or WebView version, module hash, power mode and
thermal conditions. Start with a fresh app launch, keep the page visible
and separate the first run from repeats. Page timers start after loading,
so time app launch to usable controls separately.

1. On the [draft page](../wasm/README.md#time-a-private-test-ballot-on-a-phone),
   run once, then choose **Run 3 tests**. Require `matched: true`. Save the
   reported ranges and medians for display, preparation, finish and total.
   Workers start afresh each trial. Finish checks an existing signature,
   so the measurement excludes device signing.
2. On the [paired draft page](../wasm/README.md#compare-draft-arithmetic-on-a-phone),
   choose **Run 4 pairs**. Copy the complete report and check the HACL*
   hash against `draft.wasm` above. On the build machine run
   `node wasm/check-draft-pairs.ts build/device/draft-pair.html < copied.json`
   with the original reference page. Retain the order and individual trials
   so a slow first launch or a hot device is visible.
3. On each [tally page](../wasm/README.md#test-a-signed-tally-on-a-phone),
   enable agreement and run once plus three repeats. Require
   `nativeMatch: true`. Record evidence bytes, startup, recount and
   agreement times and the 30-second warning flags. Agreement replays
   the same record twice. Record any ten-minute timeout as a failed step.
4. Separately, cancel during each operation and retry to a full match.
   Record unsupported workers, crashes and mismatches even when retry
   succeeds. Repeat under a memory profiler. Report baseline, peak and
   post-cancel use for the app and web content processes, with the tool,
   metric and sampling interval. Identify missing processes. A single
   [Android memory snapshot](https://developer.android.com/tools/dumpsys#meminfo)
   or the shell’s [Xcode memory gauge](https://developer.apple.com/documentation/xcode/gathering-information-about-memory-use)
   alone cannot establish the peak across workers.

## Establish a native comparison

The `make wasm-draft-device-test`, `make wasm-draft-device-pair-test` and `make wasm-tally-device-test` gates
exercise the pages in desktop Chromium and WebKit. The [APK check](../tests/check_android.py) rejects
native libraries and a voting bridge. Neither runs the phone bindings.

Start on a host with the [client toolchains](clients.md#host-clients).

```sh
make poll-cli draft-native-test
./scripts/check-clients.sh swift kotlin
./scripts/check-draft-clients.sh swift kotlin
```

The [native cleanup checks](clients.md#what-gets-cleared) inspect selected
C buffers before release on the host. The signed Swift and Kotlin tests
also check that caller-owned inputs and retained reviews survive session
cleanup. They do not measure residue on a phone.

Run the [native comparison](../wasm/README.md#compare-hacl-with-the-portable-and-native-builds)
with `make native-hacl-test`. It builds temporary programs for two comparisons.
One redirects group exponentiation throughout the fixture. The other keeps
public verification on Lean and GMP and redirects just the 32-byte scalar
operations. Start with the [64-bit mixed build](shared-core.md#native-drafts-with-fixed-width-scalar-operations)
on arm64. Its smaller overhead on this Mac is a reason to measure it first.
For physical native measurements, implement these steps.

1. Build the [C bridge and Lean runtime](../scripts/build-native.sh) for
   iOS device arm64 and each supported Android NDK ABI. Link the
   [Swift modules](../native/module.modulemap) or both Kotlin JNI libraries
   into separate test targets. Keep the practice app unchanged.
2. Port the [Swift](../tests/clients/SwiftDraftTest.swift) and
   [Kotlin](../tests/clients/Draft.kt) fixture checks. Time `present`,
   preparation and `finish` separately. End preparation when Swift
   `TestDraft.select` returns or Kotlin `SyntheticDraft.withSelection`
   enters the callback. Compare presentation, review and completed
   submission byte for byte. Also compare refusals, cancellation and
   one-use behavior. Measure public `verifyTally` and `verifyAgreement`
   separately against [the host replies](../scripts/check-clients.sh).
3. Alternate ordinary Lean and HACL* first across four pairs per workload.
   Keep compiler settings, inputs and device fixed. Save build hashes,
   link maps and the actual call path in each optimized binary and runtime.
   Confirm adapter calls on the intended powers. The
   [host CLI inspection](../scripts/check-native-arithmetic.py)
   supports macOS arm64 and Linux x86-64. It cannot identify the backend
   linked into a phone app.

Before using real keys, review the compiled private path independently of
speed. Follow [nonce derivation](../SafeVote/Format2/Nonce.lean) through
fixed-width integer reduction, [encryption](../SafeVote/Format2/ContestProof.lean)
of zero and nonzero marks, and [proof construction](../SafeVote/Format2/ProofAssembly.lean).
The integer prover makes two [masked passes](../SafeVote/Format2/SimulationScan.lean)
over the full branch list. Native [group powers](../SafeVote/Profile/ScalarPower.lean)
still decode secret exponents into Lean natural numbers. In Wasm the
adapter receives the fixed-width bytes directly.
Check secret-dependent branches, indexing, allocation and scalar arithmetic
in Lean and the [power adapter](../wasm/benchmark-hacl.c).

On each target, trace [buffer ownership](clients.md#private-session-bindings)
through success, refusal, allocation failure and cancellation. In Swift,
retain a review beyond the draft’s lifetime, then release the last `Data`
owner. On Android, throw from the review callback and check that the
session closes while the caller’s array remains intact. Check the JNI
input copies separately. Instrument native buffers immediately before
release, never after free. Record only whether expected bytes were cleared
or preserved. Shared Lean values and caller copies can outlive the call.

Require fixed-width secret processing and target-specific evidence.
Matching bytes and stable timings alone cannot establish constant-time
execution or erasure.
