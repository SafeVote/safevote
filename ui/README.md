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

On first use, `make android-deps` downloads about 204 MB into `build/android-maven/`. The APK target calls it for you. [The inventory](kotlin/maven.sha256) pins every plugin, library and metadata file. For Maven Central artifacts the [collector](../scripts/android_maven.py) tries [Google’s mirror](https://docs.cloud.google.com/docs/buildpacks/java#google_cloud_hosted_maven_central_mirror) first. A digest mismatch stops collection. Gradle verifies the complete directory before loading plugins and resolves dependencies offline. A changed inventory needs a fresh directory. Move the old one aside before collecting again.

To build from a separately retained Maven copy, run `python3 -IB scripts/android_maven.py stage /path/to/maven build/android-maven` before the first build. The SDK, JDK, Gradle and inputs for `make wasm-practice` must also be available. The [Android workflow](../.github/workflows/android.yml) prepares the page before launching Gradle with an empty home.

Both the SwiftUI and Kotlin builds run `make wasm-practice`. They bundle the page as `web/index.html` on Apple platforms and `assets/index.html` on Android. Lean runs in a WebAssembly worker inside the page. The native apps display it in a WebView without a native voting bridge.

### Compare two unsigned Android builds

Start with two unsigned APKs from separate clean builds of the same commit,
variant and toolchain. Keep each original file. The workflow above produces
a **signed debug APK**. For this comparison, request the unsigned release
variant before distribution signing. Availability of every release-only
Gradle dependency in the pinned debug inventory still needs verification.

On each builder, inspect its own unsigned APK against the page from that
checkout. Pass the actual APK path in place of `practice-unsigned.apk`.

```sh
python3 -IB tests/check_android.py practice-unsigned.apk "$ANDROID_HOME/build-tools/35.0.0/aapt2"
```

After both inspections pass, compare the two original files offline. Only
Python 3 is needed for this step.

```sh
python3 -IB tests/check_android.py --compare-unsigned first.apk second.apk
```

The [comparison](../tests/check_android.py) requires matching SHA-256
digests of the complete files. It reports added, removed and changed entries
and flags packaging differences even when the extracted contents match.
It refuses duplicate entries and recognized APK signing blocks or JAR
signatures. It cannot establish who built a file or authenticate a signed
distribution. The [Android workflow](../.github/workflows/android.yml)
tests the comparison on fixtures and builds one signed debug APK.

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
