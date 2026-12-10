# The practice desk

The practice desk lets a person try a made-up vote on their own device and check a receipt or a result file with no connection. It is one page that runs from disk in a browser and inside the Swift and Kotlin hosts. It uses the same words and patterns as the voter site, and the terms of the [glossary](../docs/glossary.md).

The desk has three screens. **Ballot** is for marking, reviewing and casting a practice ballot. **Receipt** checks a signed receipt against the election record. **Result** closes the practice election and checks the count.

Screens from the running browser desk show the [ballot](previews/web-ballot.png), a [checked receipt](previews/web-receipt.png), the [result](previews/web-result.png) and the [receipt on a phone](previews/web-phone-receipt.png). `tests/desk-browser.ts` captures them into `build/previews/` on every run. The [iPhone](previews/iphone-receipt.png) and [Android](previews/android-result.png) images predate the current design.

| Screen | What a person does | What the desk says |
| --- | --- | --- |
| Ballot | Chooses Yes or No, then **Review ballot**, then **Cast ballot**. **Edit** and the browser's Back button return to the choice and keep it. | The steps are numbered 1 to 3. A missing choice is reported beside the question. **How can I check the encryption?** offers the draft check, which discards the draft. |
| After casting | Saves the receipt with **Save receipt** and copies the election code. | **Ballot received**, the ballot's number in the record and the name of the saved file. An unsaved receipt asks before the page is closed. A second ballot replaces the first, and the review screen says so before it is cast. |
| Receipt | Opens the practice receipt, **Choose a receipt file** or **Try the example receipt**. After the count, **Add the election record**. | Whether the ballot is in the record, in the final record, missing from the count or in conflict with it. A file from an election this device has not seen needs the election code from the notice first. |
| Result | **Close and count**, **Choose a result file** or **Try the example result**. **Save election record** keeps the file a saved receipt is checked against later. | The totals as a table and the number of ballots counted, shown only after the witnesses' signatures and the proof behind the totals pass. **What was checked?** says where the check stops. |

**Election details** beside each screen names the election in view, its election code and where it is checked. It shows no code until a check has confirmed one.

## How it behaves

- Every problem has a title that says what kind it is: a file the desk cannot use, an election code to check, a practice election that has ended, a step to try again, a check that found a problem, or a device that could not finish. A problem with a field appears beside the field.
- Focus moves to the heading of each new screen, or to what a check found. Progress shows in a toast that stays in view, names each part of a long check and is announced.
- The three screens and the review step are entries in the browser history. A reload opens the same screen. A marked ballot or an unsaved receipt asks before the page is left.
- No control is disabled without saying why. Every target is at least 44 px, no state depends on colour alone, and the page reflows at 320 px.
- Every word a person reads comes from the [desk message catalogue](i18n/locales/en/desk.ts).

Local imports use the operating system's file picker. The desk has no telemetry, no remote fonts and no stored choices, keys or ballot openings. A saved receipt holds public information only. Someone who also learns the voter's identity may learn that they took part.

## How it is built

The [SolidJS desk](web/desk.tsx) uses [shared components](components/README.md), the shared design tokens and Tailwind CSS. The checks themselves live in the [browser verifier](web/verifier.ts) and the [practice election](web/practice.ts). `make legacy-web` compiles all of it, with local fonts, into `build/web/ui/web/`, and both native builds copy that folder. The same page runs in a browser, in a SwiftUI-hosted WKWebView and in a Kotlin Android WebView. The [bridge](web/native.d.ts) passes bounded messages through the Lean ABI when a host links it. The standalone web verifier uses Web Crypto and the published transcript, which gives the project a second implementation for differential tests. The practice election creates its own keys in one process and exercises the real wire format. Its local signers stand in for the roles of an election without being independent of each other.

## Run the practice desk

| Target | Run from the repository root | Verifier in the supplied build |
| --- | --- | --- |
| Browser | Run `make legacy-web` and open `build/web/ui/web/index.html` on disk in a current browser with Web Crypto. The scripts, fonts and signed example are bundled. | Independent TypeScript verifier. |
| SwiftUI on macOS | Run `scripts/build-swift-desk.sh macos`, then open `build/SafeVote Desk.app`. The app carries the library and the Lean runtime, so it does not depend on this checkout. | Native Lean through the public C ABI. |
| SwiftUI on iOS Simulator | Run `scripts/build-swift-desk.sh ios-simulator` on Apple silicon, then `xcrun simctl install booted "build/ios-simulator/SafeVote Desk.app"` and `xcrun simctl launch booted org.safevote.practice`. | Bundled web verifier. The Swift bridge selects Lean when the target includes a linked CSafeVote module. |
| Kotlin on Android | Open [the Android project](kotlin/) in Android Studio, or use Gradle 8.10.2, JDK 17 or 21 and SDK 35 to run `gradle -p ui/kotlin assembleDebug`. Install the generated APK on an emulator or device with a current WebView. | Bundled web verifier. The Kotlin bridge selects Lean when matching native and JNI libraries are packaged for the device ABI. |

A new practice ballot creates a fresh, temporary election. On **Receipt**, **Try the example receipt** checks a separately generated record. The bundled [receipt](../examples/remote-v1/remote-receipt.json) and [result](../examples/remote-v1/remote-result.json) can also be chosen from disk. A practice election gets a new election code every time. To check a practice receipt after the page was closed, copy the code with **Copy election code** before leaving.

To follow a receipt from casting to the count, save it while voting is open. Close the practice election on **Result** and choose **Save election record**. Later, open the saved receipt with **Choose a receipt file**, enter the election code, then choose **Add the election record**. The desk checks the witnesses' signatures, the saved receipt against the final record and the ballot's signed place in it. The receipt of a replaced ballot is still in the record at its own place. A receipt that the final record leaves out or contradicts is reported as a problem to take to the election organizer. The saved files are named `safevote-receipt.json` and `safevote-closing-history.json`.

## Tests

`make ui-test` compares the browser verifier with the Lean executable, including a real cast, draft check, replacement and close. Set `CHROMIUM` to a Chromium-family executable and run `make desk-browser-test` to walk every screen of the desk from disk. That journey covers the browser history, focus, the progress messages, saved files, each kind of problem and changed files. On every screen it runs axe-core and checks target sizes, control names, plain words and reflow at 320 px. It also checks that the desk makes no network request and opens no browser dialog. `make engines-test ENGINES=webkit` runs the same journey in WebKit.

These tests cover behavior. Studies of accessibility and usability with people are a separate milestone.
