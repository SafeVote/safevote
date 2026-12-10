# Offline Format 2 practice ballot

Try marking and reviewing a synthetic ballot without an account or network connection. The browser, SwiftUI apps for macOS and iOS, and Kotlin app for Android all load the same self-contained page. Lean runs in a WebAssembly worker inside the page. The native shells provide a WebView with no native voting bridge.

## Try it in a browser

Install the [Wasm build tools](../wasm/README.md#build), run `make wasm-practice` and open `build/wasm/draft.html` directly. Pick a choice or explicitly skip the question. Review the labels, then edit or check for updates and finish. Editing discards the previous encrypted draft. A correction clears the choices and a key change requires explicit acceptance of the replacement key.

The [practice guide](draft/README.md) walks through each scenario. The exercise ends without signing, casting or saving evidence. For a complete test election, see the [developer rehearsal](../docs/development.md).

## Run the same page in a native shell

Both builds run `make wasm-practice` and copy the result into the app as `web/index.html` on Apple platforms and `assets/index.html` on Android.

- On a Mac with Xcode, run `scripts/build-swift-desk.sh macos` and `open "build/SafeVote Desk.app"`.
- For iOS Simulator on Apple silicon, boot a simulator and run the following commands.

```sh
scripts/build-swift-desk.sh ios-simulator
xcrun simctl install booted "build/ios-simulator/SafeVote Desk.app"
xcrun simctl launch booted org.safevote.practice
```

- For Android, use JDK 17, Android SDK 35 and Gradle 8.10.2. Run `gradle -p ui/kotlin assembleDebug` and install the APK from `ui/kotlin/build/outputs/apk/debug/` on a device or emulator with a current Android WebView.

## Check a change

`make wasm-practice-test` runs the session tests and offline browser journeys in Chromium and WebKit. `make ui-test` covers hosted voter sessions, transport and asset integrity. Run `make screens-test` for the shared components, practice screens and [hosted voter screens](storybook/stories/voter/ballot.stories.tsx).

On each native device, also try editing, a correction, a key replacement and switching away during review. Check that backgrounding clears the practice session. Check keyboard and screen reader navigation, visible focus, status announcements and reflow at 320 pixels. Convey each state with text as well as color.

Keep decisions in [session.ts](draft/session.ts), presentation in [view.tsx](draft/view.tsx), and worker and browser access in [host.tsx](draft/host.tsx). See the [interface guide](../docs/interfaces.md).
