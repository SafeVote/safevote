# Measure ballot arithmetic on a phone

**You can time the WebAssembly ballot and recount on a phone today.** The
[SwiftUI desk](../ui/swift/VotingDesk.swift) and
[Android desk](../ui/kotlin/src/main/java/org/safevote/desk/VotingDesk.kt)
run the [practice ballot](../ui/draft/build.ts) in a WebView with the private
`draft.wasm` worker. The separate tally page uses `format2.wasm`. Both
[installed modules](../wasm/build.py) use 32-bit HACL* for 4096-bit group
powers. The Swift and Kotlin bindings
call native Lean on desktop hosts. The [Swift simulator comparison](#run-the-swift-draft-in-the-ios-simulator)
also runs the native ballot code on an arm64 iOS simulator. Physical
phone builds of the native library remain open.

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
   Save the `linearBytes` array as well. Each trial records the initial
   Wasm capacity, the capacity after each of the three stages and the
   largest capacity reached by either of the two successive workers.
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
   agreement times and the 30-second warning flags. Save `linearBytes`
   to compare the worker’s starting capacity with its size after each
   check. Both checks share a single Wasm memory. Agreement replays
   the same record twice. Record any ten-minute timeout as a failed step.
4. Separately, cancel during each operation and retry to a full match.
   Record unsupported workers, crashes and mismatches even when retry
   succeeds. Repeat under a memory profiler. Report baseline, peak and
   post-cancel use for the app and web content processes, with the tool,
   metric and sampling interval. Identify missing processes. A single
   [Android memory snapshot](https://developer.android.com/tools/dumpsys#meminfo)
   or the shell’s [Xcode memory gauge](https://developer.apple.com/documentation/xcode/gathering-information-about-memory-use)
   alone cannot establish the peak across workers.

## Run the Swift draft in the iOS simulator

On Apple Silicon with Xcode and an installed iOS simulator, use the
[pinned source checkouts and HACL* archive](../wasm/README.md#build)
from the browser build. Set `LEAN4_SRC` and `LEAN_VIR_SRC` if you
keep the sources outside `build/wasm-deps`. Use the identifier of an
available simulator. Omit `--standalone` for a booted simulator. If
`xcodebuild -checkFirstLaunchStatus` fails, stop before calling Xcode’s
`simctl` wrapper, which can start component setup. With an existing
compatible runtime you can instead export `SIMCTL` pointing directly to
its installed `simctl` executable.

```sh
if [ -n "${SIMCTL:-}" ]; then
    "$SIMCTL" list devices available
else
    xcodebuild -checkFirstLaunchStatus && xcrun simctl list devices available
fi
python3 -IB scripts/benchmark-ios-draft.py --compare-all --simulator "$UDID" --standalone
python3 -IB scripts/check-ios-draft-routing.py
```

Use `--build-only` in place of `--simulator "$UDID" --standalone` to
cross-compile and sign locally without running. The [driver](../scripts/benchmark-ios-draft.py)
writes binaries and link maps under `build/ios-draft-benchmark/`.
It compiles the [C bridge](../native/safevote.c), its Lean dependencies
and a [single-threaded test runtime](../tests/clients/ios-runtime.cpp).
The portable build uses Lean's portable integers. The mixed build sends
private scalar powers and products to the pinned 64-bit HACL* adapter.
The third build also sends public group powers in `Profile.Crypto`
to HACL*. Use `--compare-hacl` for the original portable and mixed pair.
The host GMP comparison below uses a different runtime.

The [Swift replay](../tests/clients/SwiftDraftBenchmark.swift) receives
the same [signed fixture](../tests/clients/draft-benchmark.ts) in each
process. It checks the presentation, review and submission byte for byte.
Finish verifies a supplied signature. After four rounds it checks stale
input, cancellation and reuse of a consumed session. The driver checks
15 single powers and 75 products in each accelerated build including controls.
It prints JSON only after all selected processes pass.

On 11 December 2026 an Apple M5 Max ran the iOS 27.0 simulator with
SDK 27.2 in standalone mode. Both processes stayed alive and took turns
going first. The first presentation includes initialization. Times are
milliseconds. The last column uses each trial's sum before taking the median.

| Build | Trial | Present | Select and prepare | Finish | Sum |
| --- | --- | ---: | ---: | ---: | ---: |
| Portable Lean | First | 2,914 | 4,397 | 4,551 | 11,863 |
| Mixed HACL* | First | 2,989 | 3,862 | 4,564 | 11,415 |
| Portable Lean | Median of next three | 2,872 | 4,394 | 4,551 | 11,825 |
| Mixed HACL* | Median of next three | 2,865 | 3,853 | 4,543 | 11,261 |

Preparation took less time in all four mixed trials. Its warm median
fell by 12.3%. Presentation and finish still consumed about 7.4 seconds
together. The follow-up below tests how much of that work depends on
the public arithmetic backend.

### Accelerating public group powers

In a second run on the same simulator, each warm process went first,
second and third once. All three produced identical fixture bytes. Host
load differed between runs. Compare rows within this table.

| Build | Trial | Present | Select and prepare | Finish | Sum |
| --- | --- | ---: | ---: | ---: | ---: |
| Portable Lean | First | 3,239 | 5,221 | 5,739 | 14,199 |
| Private HACL* | First | 3,909 | 5,121 | 6,138 | 15,168 |
| Private and public HACL* | First | 1,657 | 1,839 | 1,666 | 5,162 |
| Portable Lean | Median of next three | 3,681 | 5,459 | 5,964 | 15,212 |
| Private HACL* | Median of next three | 3,970 | 4,912 | 5,823 | 14,854 |
| Private and public HACL* | Median of next three | 1,269 | 1,570 | 1,516 | 4,405 |

Adding public group powers cut the warm median of presentation plus finish
from 9,942 to 2,835 ms. The median of the three-phase sum fell by 70%.
A separate diagnostic counted 82, 111 and 139 group calls in the first
round and 81, 111 and 139 in each warm round. With 192 calls in the controls,
that matches the timed driver's check of 1,517 calls.

The [routing check](../scripts/check-ios-draft-routing.py) reads direct
branches and symbols in the two unstripped arm64 simulator executables.
It checks the scalar adapter, public routes and remaining ordinary powers,
including Ed25519 decoding. The SHA-256 digests in this run were
`acaa67054551c8c53e7078e6e0e704604b9f1305588b6eaf8fea994c5642e766`
for the private adapter and
`1591d0568daaba54adbc95274b34722c5cbde8557b6a5b86e062a5745192a491`
with public group powers enabled. The checks depend on the pinned compiler's
symbol names and cover direct calls. They establish neither execution of
every branch nor timing safety.

### Checking the native scratch clear

The timings above predate the native stack clear. A separate iOS 27.0
standalone replay with SDK 27.2 matched the same signed fixture for all
four rounds and controls in all three builds. Both accelerated images
passed the direct call checks with a clear after each private power,
multiplication and reduction. Their SHA-256 digests were
`ea8af5d8a8163cdd7c40613e1a192e2a874f9fb108f91ecc789d84e3c3c08a09`
for private operations and
`0485efad28278460aa5ed1e770aaa422807438aa49ef1d8440803860ea9eff8d`
with public group powers enabled.

Inspect each helper in the same images. Both set `x0` to a fresh stack
array and `w1` to `0x4000`. Match the branch destination to the
`_bzero` stub address in the second listing.

```sh
for image in build/ios-draft-benchmark/DraftBenchmark*HACL; do
    xcrun llvm-objdump -d --disassemble-symbols=_clear_hacl_stack "$image"
    xcrun llvm-objdump --macho --indirect-symbols "$image" | grep _bzero
done
```

Run the [serial cleanup probe](../wasm/test-hacl-scratch.c) separately
with the same Swift driver and signed fixture. It builds only the
instrumented mixed executable and discards it after the replay. It
leaves existing comparison images in place and reports no timings.

```sh
python3 -IB scripts/benchmark-ios-draft.py --check-cleanup --simulator "$UDID" --standalone
```

The driver requires exactly 251,040 adapter bytes and 315 clears across
15 single powers and 75 products, including the cancellation check.
Each fresh 16 KiB array covered the observed 2 KiB work arrays and read
back as zero. This checks one instrumented layout on normal return.
It does not establish cleanup of every nested frame, register, heap copy
or interrupted operation.

### Check Swift ownership on the simulator

Use the same signed fixture to inspect the draft handle and reply allocations immediately before release.

```sh
python3 -IB scripts/benchmark-ios-draft.py --check-swift-cleanup --simulator "$UDID" --standalone
```

On iOS 27.0 Simulator with SDK 27.2, the [Swift ownership checks](clients.md#inspect-the-swift-and-kotlin-bridges) passed. The retained review outlived the handle, and the native allocations cleared before release. The run included 12 private powers and 60 products. A separate build that cleared only the reply header stopped with the expected exit status 87. The observer cannot account for every Swift-managed copy. Repeat on physical devices.

Start physical phone trials with both HACL* routes enabled alongside the
portable baseline. These results cover one synthetic ballot on a shared
Mac. Device signing, memory use and performance on real phones remain open.

## Compile the Lean modules for Android arm64

Run the [offline builder](../scripts/android_draft_object.py) with the
pinned toolchain, a clean checkout of the [pinned Lean sources](../wasm/build.py)
and LLVM’s `llvm-nm` on your path. Set `LLVM_NM` to its absolute path if needed.

```sh
LEAN4_SRC=/path/to/lean4 python3 -IB scripts/android_draft_object.py --jobs 3
```

The compiler targets `aarch64-linux-android28` using only the freestanding
compiler and Lean headers. The linker keeps the modules reached from the
[native bridge](../native/safevote.c). A trial shared link rejects text
relocations. The helper checks the entry points, lists unresolved symbols
and writes the relocatable object to `build/android-draft/generated.o`.

Repeated builds on an arm64 Mac from the `8dd24b9d` sources compiled 1,372
modules and produced the same 19,186,192-byte object. Its SHA-256 was
`094a428949fbef781581f147b67e5cb112e1910aef78d4f0fc3e88dafdfa3b4a`.
All 12 initializers and 26 bridge functions resolved. The remaining
references were 117 Lean runtime names, `malloc` and `__aarch64_ldadd4_relax`.
The optional `--runtime-reference FILE` found the Lean names in a portable
iOS simulator build. That comparison covers names alone.

The [first NDK run](https://github.com/SafeVote/safevote/actions/runs/48818075919)
compiled all modules but failed at the final link. The earlier partial link
had discarded three callbacks from the portable runtime into the generated
standard library. The builder now retains `lean_list_to_array`,
`lean_array_to_list_impl` and `lean_io_eprintln` alongside the bridge
entry points. A local arm64 partial link over the same modules reproduced
all three missing callbacks before this change and retained all three after it.

### Link the Android probe with the NDK

The [Linux rerun at `f20fd70b`](https://github.com/SafeVote/safevote/actions/runs/48820535912/job/150107841713)
linked the arm64 API 28 probe, checked both JNI builds and assembled the
separate debug and unsigned release APKs. The run recorded these SHA-256 values.

| Output | SHA-256 |
| --- | --- |
| Generated Android object | `15522b4a164d6f666cb1cfa171557ec82806bb7cfc4d83c7547ab3653bfe8e48` |
| Portable `libsafevote.so` | `dc60e6ac47673a79be26b544ac3eb2871498f76a83b99c5a03431d28efdc20cf` |
| NDK inventory before and after linking | `499827b43b531315303f741d94026973451aebe70c58e48d5057bd8a500206d9` |

The 19,200,320-byte generated object had the same digest on an arm64 Mac.
The comparison across hosts covers the relocatable object alone.
The inventory comparison establishes stability during the build. Approval
requires an independent source for the expected digest. The practice APKs
remain separate from the native probe. Both cleanup cases still need to run
under ART on a device.

The [Android workflow](../.github/workflows/android.yml) has an optional
`native_link` input for manual runs. It uses the [Ubuntu runner’s NDK](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2604-Readme.md)
at version 27.3.13750724 and the pinned Lean and lean-vir sources from
the practice build. To run locally, point `NDK_BIN` at the NDK’s LLVM
bin directory for your host.

```sh
export CC_ANDROID="$NDK_BIN/aarch64-linux-android28-clang"
export LEAN4_SRC=/path/to/lean4 LEAN_VIR_SRC=/path/to/lean-vir
python3 -IB scripts/android_draft_object.py --link-ndk --jobs 3
```

The optional build compiles the portable Lean runtime, serial startup
and C bridge. It links static libc++, checks all 28 exported functions
against the C headers and links both JNI controls before writing
`build/android-draft/portable/libsafevote.so`. This probe assumes a
single caller. Keep it separate from the practice APK, which uses Wasm.

An arm64 Mac build of the portable runtime passed presentation, selection,
review, signed completion and cancellation. Check the Android link on the
runner and run both controls on hardware. The native probe still uses
Lean arithmetic. Validate the private HACL* adapter separately.

## Prepare the Android JNI cleanup probe

The [standalone runner](../scripts/check-android-jni.py) builds the same
[Kotlin test](../tests/clients/JniCleanup.kt) as the host. It uses the
pinned Kotlin compiler and D8 from the local Maven inputs. With Node,
`JAVA_HOME` and `ANDROID_HOME` (platform 35) set, acquire those inputs once
with `make android-deps`. The following steps work offline.

```sh
python3 -IB scripts/check-android-jni.py --dex-only
```

This checks compilation and reports the DEX archive and synthetic packet
hashes. It runs no native code. The next steps require **a separate
Android arm64 build of libsafevote.so** and all its non-system dependencies.
The desktop libraries cannot be used. Producing that target build remains
open. Set `CC_ANDROID` to the NDK's `aarch64-linux-android28-clang` driver.
List every non-system shared library required by `DT_NEEDED` after the
library in both commands. Set each library’s `DT_SONAME` to its filename.
Leave runtime paths unset or use the literal `$ORIGIN`. Before contacting
a phone, the runner uses the NDK’s `llvm-readelf` and API 28 arm64 stubs to
check the dependency list for both JNI variants. It rejects missing or
extra libraries and attempts to replace system libraries. Only a device run
can test how Android resolves symbols and loads the libraries.

```sh
python3 -IB scripts/check-android-jni.py --build-only --cc "$CC_ANDROID" "$LIB/libsafevote.so"
python3 -IB scripts/check-android-jni.py --serial "$SERIAL" --cc "$CC_ANDROID" "$LIB/libsafevote.so"
```

Use a disposable arm64 test phone with API 28 or later, USB debugging,
`adb` on the host and permission to run `app_process64` as the shell user.
The runner stages a read-only DEX archive and temporary libraries in a
fresh directory under `/data/local/tmp`. It pipes the fixed signed sample
to two fresh ART processes and removes the directory on exit. It neither
installs an APK nor changes the practice desk.

The [observer](../tests/clients/jni-cleanup.c) checks JNI input buffers
just before release. The test covers allocation failures, cancellation,
a throwing review callback, caller-owned arrays and a successful finish.
A second build must detect a deliberately shortened wipe with exit 87.
Only a successful device run checks those paths on Android. This cannot
establish erasure of ART or Lean copies, or cover an app's lifecycle.

## Establish a native comparison

The `make wasm-draft-device-test`, `make wasm-draft-device-pair-test` and `make wasm-tally-device-test` gates
exercise the pages in desktop Chromium and WebKit. The [APK check](../tests/check_android.py) rejects
native libraries and a voting bridge. Neither runs the phone bindings.

Start on a host with the [client toolchains](clients.md#host-clients).

```sh
make poll-cli draft-native-test
./scripts/check-clients.sh swift kotlin
./scripts/check-draft-clients.sh swift kotlin
./scripts/check-draft-clients.sh swift-cleanup kotlin-cleanup
```

The [native cleanup checks](clients.md#what-gets-cleared) inspect selected
C buffers before release on the host. The [bridge probes](clients.md#inspect-the-swift-and-kotlin-bridges)
use a signed ballot to check that caller-owned inputs and retained reviews survive session
cleanup. They do not measure residue on a phone.

Run the [native comparison](../wasm/README.md#compare-hacl-with-the-portable-and-native-builds)
with `make native-hacl-test`. It builds temporary programs for two comparisons.
One redirects group exponentiation throughout the fixture. The other keeps
public verification on Lean and GMP and redirects just the 32-byte scalar
operations. On arm64 compare both routes with a baseline built for the same target.
The [mixed build on this Mac](shared-core.md#native-drafts-with-fixed-width-scalar-operations)
keeps GMP for public powers. The [iOS simulator](#accelerating-public-group-powers)
uses portable Lean for those powers unless the public HACL* route is enabled.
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
over the full branch list. The default native [group powers](../SafeVote/Profile/ScalarPower.lean)
still decode secret exponents into Lean natural numbers. In the installed Wasm draft and the
[optional desktop library](shared-core.md#try-the-private-arithmetic-in-the-desktop-library),
the adapter receives the fixed-width bytes directly.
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
