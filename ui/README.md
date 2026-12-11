# Offline Format 2 practice ballot

**Want to try the ballot before you vote?** Mark an answer, check it on the review screen and change your mind. You can also see what happens if the question changes or you need a new voting key.

Practice runs on your device without an account or internet connection. Nothing is signed or sent. You can repeat the exercise as often as you like.

## Try it in a browser

If you already have the practice page, open `draft.html` directly in your browser. To build it yourself, install the [Wasm build tools](../wasm/README.md#build), run `make wasm-practice` from the repository root and open `build/wasm/draft.html`.

| What you want to try | Choose |
| --- | --- |
| Change an answer or leave the question blank | **Start practice** |
| Review a corrected question before answering again | **Practice with a correction** |
| Start over with a replacement voting key | **Practice with a new voting key** |

The [practice guide](draft/README.md) walks through each screen. Keep the page visible while you work. Switching away clears your choices.

To cast a ballot, get a receipt and see which vote counted after a replacement, try the [developer rehearsal](../docs/development.md).

## Run the same page in a native shell

The macOS, iOS and Android apps include the same offline ballot. Choose your platform to try the controls and review screen on that device.

**Mac.** With Xcode installed, run these commands from the repository root.

```sh
scripts/build-swift-desk.sh macos
open "build/SafeVote Desk.app"
```

**iOS Simulator.** On an Apple silicon Mac, boot a simulator, then run these commands.

```sh
scripts/build-swift-desk.sh ios-simulator
xcrun simctl install booted "build/ios-simulator/SafeVote Desk.app"
xcrun simctl launch booted org.safevote.practice
```

**Android.** Set `ANDROID_HOME` to an SDK with API 35 and build-tools 35.0.0. Use JDK 17 and [Gradle 8.10.2](kotlin/gradle.sha256). Run `make android-apk` from the repository root. If Gradle is outside your path, append `GRADLE=/absolute/path/to/gradle`. This builds the page, assembles the app, checks the debug signature and compares the embedded page with the original. Install the APK from `ui/kotlin/build/outputs/apk/debug/` on a device or emulator with a current Android WebView.

On first use, `make android-deps` downloads about 315 MB into `build/android-maven/`. Both APK targets call it for you. [The inventory](kotlin/maven.sha256) pins every plugin, library and metadata file. For Maven Central artifacts the [collector](../scripts/android_maven.py) tries [Google’s mirror](https://docs.cloud.google.com/docs/buildpacks/java#google_cloud_hosted_maven_central_mirror) first. A digest mismatch stops collection. Gradle verifies the complete directory before loading plugins and resolves dependencies offline. A changed inventory needs a fresh directory. Move the old one aside before collecting again.

To build from a separately retained Maven copy, run `python3 -IB scripts/android_maven.py stage /path/to/maven build/android-maven` before the first build. The [Apple silicon release kit](../docs/release-kit.md#assemble-android-from-the-kit-on-apple-silicon) can restore the JDK, SDK, Gradle, Maven and Wasm build inputs for two offline APK builds. The [Android workflow](../.github/workflows/android.yml) prepares the page before launching Gradle with an empty home.

Both the SwiftUI and Kotlin builds run `make wasm-practice`. They bundle the page as `web/index.html` on Apple platforms and `assets/index.html` on Android. Lean runs in a WebAssembly worker inside the page. The native apps display it in a WebView without a native voting bridge. For this offline walkthrough, keep SwiftUI and the Android activity as thin shells. The page already shares the controls, accessibility labels and session transitions. Another cross-platform widget toolkit would duplicate that surface and would still need platform-specific navigation and background handling.

### Check cancellation and app switching in iOS Simulator

On an Apple silicon Mac with Xcode, choose a matching installed iPhone type
and iOS runtime. Substitute their identifiers in this example.

```sh
make wasm-practice
xcrun simctl list devicetypes
xcrun simctl list runtimes
python3 -IB tests/check_ios_desk.py \
  --device-type com.apple.CoreSimulator.SimDeviceType.iPhone-17e \
  --runtime com.apple.CoreSimulator.SimRuntime.iOS-27-0
```

The [runner](../tests/check_ios_desk.py) creates a temporary simulator,
installs a test app and deletes the simulator afterward. Set `SIMCTL` to
the matching executable if you run it outside Xcode’s default toolchain.
The [test app](../tests/IOSDeskTest.swift) uses the same WebView controller,
offline rules and bundled page as SafeVote Desk. It cancels a preparation
with a live worker, reviews a new answer, switches to Settings and returns.
It checks that the page removed the review and called worker termination
while hidden. The same app and page must then show an unmarked ballot with
review disabled. A reload fails the check. From that blank ballot the test reviews **yes**, edits it to **Skip this question**, checks that the new review says **Skipped**, finishes and opens a blank practice ballot again.

Only the test app drives the page controls and tracks worker lifetimes.
It does not inspect messages or save screenshots. Check touch targets,
app-switcher previews and memory use separately on physical devices.

### Check the Android review on a test device

Use an unlocked test device or emulator with an authorized ADB connection
and no personal data. Run this on Android 15 (API 35) and an earlier supported
version. The device must already have the exact debug APK from
`make android-apk` installed. Keep that APK and the generated practice page
in this checkout. Set `ANDROID_HOME` and put `adb` on your path.

```sh
python3 -IB tests/check_android_device.py --serial emulator-5554
```

Replace the example serial with your test device’s serial. Follow the prompts
on the device and type `pass` in the terminal only after each check succeeds.
Check status icon contrast, controls near the system bars and the sample
review. Go Home during review, then return through Recents. The start screen
should replace the review. A new ballot must be unmarked with review disabled.

The [harness](../tests/check_android_device.py) checks the installed APK’s
SHA-256 before and after the exercise. It uses diagnostics scoped to the
practice activity to check that the same activity stops and resumes with
the same WebView. A fresh launch, unavailable diagnostics or an ambiguous
activity fails the check. You judge the visible result. Record the API level,
WebView version and outcome without device identifiers or screenshots.
Add `--memory` to sample the practice app’s proportional set size at start, review, background and reset. The harness reports the four readings in KiB after the final APK check. Separate WebView renderer processes and peaks between samples are outside these measurements.

The harness sends read-only ADB queries. It never installs or opens an app,
changes settings or sends taps. Run `python3 -IB tests/test_android_device.py`
to check the harness with synthetic responses and no device.

### Check live cancellation on Android

This separate test drives the controls in the installed practice app. Use a
fresh, unlocked test device or emulator with no personal data. Keep the
screen awake. Build the app and its test APK in the same checkout with
the same debug signing key. The commands below assume Gradle 8.10.2 and
`adb` are on your path. Replace the sample serial with your test device’s.

```sh
make android-apk
gradle -p ui/kotlin --offline --no-daemon --max-workers=2 \
  --no-build-cache --no-configuration-cache -Pandroid.builder.sdkDownload=false \
  "-Pandroid.aapt2FromMavenOverride=$ANDROID_HOME/build-tools/35.0.0/aapt2" \
  assembleDebugAndroidTest
serial=emulator-5554
adb -s "$serial" install ui/kotlin/build/outputs/apk/debug/SafeVoteDesk-debug.apk
adb -s "$serial" install -t ui/kotlin/build/outputs/apk/androidTest/debug/SafeVoteDesk-debug-androidTest.apk
adb -s "$serial" shell am instrument -w -r org.safevote.practice.test/org.safevote.desk.PracticeCheck
```

The [test](kotlin/src/androidTest/java/org/safevote/desk/PracticeCheck.kt)
cancels preparation while a worker is live, checks a new review and sends
the task to the background. When the terminal asks, return to SafeVote
Desk through Recents within 90 seconds. Look for both
`INSTRUMENTATION_RESULT: practice=passed` and `INSTRUMENTATION_CODE: -1`.
The page must have removed the review and called worker termination while
hidden. The same activity, WebView and document must return with an unmarked
ballot and review disabled. The test then reviews **yes**, edits it to an explicit skip, checks the second review, finishes and opens another blank ballot. This checks the app’s reset and practice controls. It cannot
confirm memory erasure or what appears in the system preview.

The instrumentation is confined to the test APK. Remove it afterward with
`adb -s "$serial" uninstall org.safevote.practice.test`. For a visual check
without installing instrumentation, use the guided device check above.

### Check the Mac review after hiding the app

On an unlocked Mac, run the [foreground test](../scripts/test-swift-desk.sh)
and leave its window in front. The test uses the same WebView controller
and content rules as SafeVote Desk.

```sh
make wasm-practice
scripts/test-swift-desk.sh
```

The test opens the practice ballot, chooses an answer, waits for review
and hides its own app. It checks that the answer disappears while the app
is hidden and that the next ballot opens with no selection. On that ballot it edits a reviewed **yes** to a skip and checks the second review, completion screen and blank next attempt. A hidden start
screen returns status 77. This means the foreground check could not run.
Keep the visibility guard enabled. Run the iOS check separately.

### Check Gradle against the retained ZIP

Start with a [verified release kit](../docs/release-kit.md#android-inputs)
for the same checkout. Use an empty Gradle home and unpack the distribution
in a new directory. Replace the kit path below with its absolute path.

```sh
export SAFEVOTE_ANDROID_GRADLE_ZIP=/path/to/kit/android/gradle-8.10.2-bin.zip
tools=$(mktemp -d)
unzip -q "$SAFEVOTE_ANDROID_GRADLE_ZIP" -d "$tools"
export GRADLE="$tools/gradle-8.10.2/bin/gradle"
export GRADLE_USER_HOME=$(mktemp -d)
make android-gradle-check
```

Keep both paths set. With `SAFEVOTE_ANDROID_GRADLE_ZIP` set, both APK targets
check the ZIP against the [source pin](kotlin/gradle.sha256) and compare
the entire installation with it before launching Gradle. This includes
the launcher, bundled JARs, executable flags and `init.d` scripts. Keep
the installation unchanged during the build. The check does not cover the
JDK, user configuration or Gradle caches. Without this variable the targets
use `GRADLE` or the Gradle on your path without checking the distribution.

### Check the Android SDK inputs

On a trusted builder, set `ANDROID_HOME` to an absolute path. Use a clean
checkout without `ui/kotlin/local.properties`. Record the installed packages
outside the SDK and retain the approved SHA-256 separately.

```sh
mkdir -p build
python3 -IB scripts/android_sdk.py inventory > build/android-sdk.json
shasum -a 256 build/android-sdk.json
```

Give each builder the reviewed digest for its operating system and architecture.
Keep the SDK unchanged during the build.

```sh
export SAFEVOTE_ANDROID_SDK_SHA256=...  # approved 64 lowercase hex digits
make android-sdk-check
```

With that variable set, both APK targets check the digest before Gradle starts.
Without it, they use the local SDK without comparing its inventory. The
[inventory](../scripts/android_sdk.py) covers every directory and file in
`platforms/android-35` and `build-tools/35.0.0`, including package metadata,
file hashes and executable flags. It ignores installation paths and timestamps.
Compare the JSON files to locate changes. This checks agreement with a
reviewed SDK installation. The [release-kit profile](../docs/release-kit.md#assemble-android-from-the-kit-on-apple-silicon) retains the original SDK and JDK archives for offline assembly.

### Check the Android JDK inputs

Start with `JAVA_HOME` pointing to a JDK 17 installation. On macOS use the
bundle’s `Contents/Home` directory. Resolve any Homebrew or tool-cache
links before checking the installation. The inventory requires a physical
path and runs without launching Java.

```sh
JAVA_HOME=$(cd "$JAVA_HOME" && pwd -P) || exit 1
export JAVA_HOME PATH="$JAVA_HOME/bin:$PATH"
mkdir -p build
python3 -IB scripts/android_jdk.py inventory > build/android-jdk.json
shasum -a 256 build/android-jdk.json
```

Get the approved digest for that platform and installation from a separate
trusted source. Runner images can change executable flags after installation,
so a digest from the original package can differ from the runner’s digest.
Keep the JDK unchanged during the build.

```sh
export SAFEVOTE_ANDROID_JDK_SHA256=...  # approved 64 lowercase hex digits
make android-jdk-check
```

With that variable set, both APK targets check the JDK before Gradle starts.
Gradle also checks its running JVM against `JAVA_HOME` before loading plugins.
The [inventory](../scripts/android_jdk.py) covers the release identity, file
contents, directory names, executable flags and link targets under `JAVA_HOME`.
It includes the bytes of Temurin’s linked Linux certificate store, so a trust
store update can change the digest. It excludes timestamps and the installation
path. This check cannot authenticate the original download or cover host libraries.

The Android workflow compares inventories before and after the build. It
enforces an independent pin only when the repository variable
`SAFEVOTE_ANDROID_JDK_SHA256` is set. A matching pair alone shows stability.

### Compare two unsigned Android builds

Use two clean checkouts of the same commit with the same JDK, SDK and
Gradle versions. From each repository root, build the unsigned release
with a fresh Gradle home. Supply `GRADLE=/absolute/path/to/gradle` if needed.

```sh
GRADLE_USER_HOME=$(mktemp -d) make android-unsigned-apk
```

This runs `assembleRelease` with release lint enabled, checks for signing
markers and inspects the package and its embedded ballot. Keep the original
`ui/kotlin/build/outputs/apk/release/SafeVoteDesk-release-unsigned.apk`
from each builder. Copy them as `first.apk` and `second.apk` to a machine
with Python 3. Compare them offline before signing.

```sh
python3 -IB tests/check_android.py --compare-unsigned first.apk second.apk
```

The [comparison](../tests/check_android.py) requires matching SHA-256
digests of the complete files. It reports added, removed and changed entries
and flags packaging differences even when the extracted contents match.
It refuses duplicate entries and recognized APK signing blocks or JAR
signatures. It cannot establish who built a file or authenticate a signed
distribution. The [Android workflow](../.github/workflows/android.yml)
tests the comparison on fixtures and inspects both the signed debug APK
and the unsigned release APK.

**Local packaging check.** Two offline builds of the Android sources at
`f8b8f92` with the 421-file Maven inventory ran all 45 release tasks,
including lint, in separate clean directories and Gradle homes on one
arm64 Mac. Both used Temurin 17, Gradle 8.10.2, SDK 35 and build-tools
35.0.0. To isolate packaging, both reused the same prebuilt practice page
(SHA-256 `3d9f32f434d27f245f920324e86c58604e19c696a9f3d4c8b911d72a1672e201`).
The 15-entry APKs matched byte for byte (4,116,467 bytes, SHA-256
`27cb9dc020ceaf1af7fe2dcde215b80fd3a299362c259769f40277348b5bdd55`).

**Regenerating the page.** Two more clean runs used the unmodified
`make android-unsigned-apk` target at `ac520a8` with the release patch
and at `a743da5`. Both ran all 46 tasks, including web page generation
and release lint. They used separate source directories, offline npm
installs, Maven repositories and Gradle homes on the same Mac. Both
used the same prebuilt Wasm modules.

| Artifact | Bytes | SHA-256 for both runs |
| --- | ---: | --- |
| Practice page | 7,019,991 | `15fcdbdca6a999dff9e0bf4924faf7c0af8327f1dc73111a8ce8261b304502b1` |
| Unsigned APK | 4,125,023 | `4631c47e1cd8b057d52db0bdb4c67e4319b7a7b6d852e30fb33a4eef45113efa` |

**Current worker.** Two isolated checkouts of `256ca2b` on the same Mac
each ran all 46 release tasks offline with separate Gradle homes. Both
used the same prebuilt Wasm inputs. The unsigned APKs each contained 15
entries. Both and the signed debug APK contained the regenerated practice
page with exactly one copy of [the inspected draft](../docs/measurements/nonce-reduction.md#checking-the-linked-draft).
The local SDK and JDK inventories measured stability on this host.

| Artifact | Bytes | SHA-256 for both runs |
| --- | ---: | --- |
| Practice page | 7,023,379 | `8d0554b60f9afbec620dcb27fb125fb8a5db310d0275c7b6ca189ba8a3c442b1` |
| Unsigned APK | 4,125,839 | `525fd054e6adad08842420f28677ab27158f58f4624711cbda22c813b02f5982` |

Repeat from one pinned commit on two independent machines, rebuilding
the Wasm modules from source on each.

## Check opening evidence

The [offline opening checker](opening/README.md) shows which guardians proved they held their shares and which entries the canvass team certified as ballot-free.

Run `make wasm-opening opening-examples` and open `build/wasm/opening.html`. Choose test mode and use the two codes and sample files in the folder printed by the command. The fourth file is deliberately incomplete. The checker should refuse it.

## Check a change

On each native device, try editing an answer, handling a correction and accepting a new key. Switch away during review and check that the session clears. Test keyboard and screen reader navigation, visible focus, status announcements and reflow at 320 pixels. Each state should be clear from the text alone.

| Command | What it checks |
| --- | --- |
| `make wasm-practice-test` | Practice sessions and offline journeys in Chromium and WebKit |
| `make wasm-opening-test` | Opening checks in the session and offline in Chromium and WebKit |
| `make screens-test` | Shared components, practice screens and [hosted voter screens](storybook/stories/voter/ballot.stories.tsx) |
| `make ui-test` | Hosted voter sessions, transport and asset integrity |

Keep decisions in [session.ts](draft/session.ts), presentation in [view.tsx](draft/view.tsx), and worker and browser access in [host.tsx](draft/host.tsx). See the [interface guide](../docs/interfaces.md).
