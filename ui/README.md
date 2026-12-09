# The one-phone voting desk

The Swift, Kotlin and browser designs use the same three destinations. **Ballot** is for marking, reviewing and casting a practice ballot. **Receipt** answers whether a particular submission appears at its signed position. **Result** checks the witnessed election count. A voter can complete all three on one screen reader or phone. An optional challenge discards the prepared ballot and enables a fresh preparation.

Screens from the running clients show the [desktop ballot](previews/web-ballot.png), [iPhone closing receipt](previews/iphone-receipt.png) and [Android election result](previews/android-result.png).

| Screen | Voter action | Evidence and feedback |
| --- | --- | --- |
| Ballot | Read the question, choose Yes or No, review, then explicitly cast. Back preserves the selection. | Keep the choice off the receipt. Explain that the association and election authorities in this on-device exercise are simulated. |
| After casting | Save the choice-free receipt or make a replacement while practice voting is open. | Show the verified position and whether it refers to an open snapshot or a close. A replacement has a new authorization and receipt. Older receipts still prove admission. |
| Receipt | Check the current receipt, a bundled example, or import a public evidence file. | Use the expectation pinned by the app or the current local session. For another election, the voter must supply a separately obtained fingerprint. Missing evidence offers another import. An authenticated contradiction preserves the receipt for a reviewer. |
| Result | Close the on-device practice election or check an already-closed example. | Show Yes, No and turnout only after verifying the close, result signatures and decryption proof. Explain the witnesses' role in checking replacements. |

Use large labeled controls, native radio buttons, visible keyboard focus and text for every state. Move focus to the new heading after navigation and announce asynchronous progress. Put the action beside the question on wide screens and keep one column on phones. Local imports use the operating system's file picker. Avoid telemetry, remote fonts and persistent storage of choices, credentials or ballot openings. A saved receipt contains public evidence. Someone who also learns the voter's identity may learn they participated.

The [SolidJS desk](web/desk.tsx) uses [shared shadcn-solid components](components/README.md) and Tailwind CSS. TypeScript, local fonts and the browser verifier are compiled into `build/web/ui/web/` by both native builds. Swift and Kotlin have separate host projects and native bridges. The common local HTML view runs in a browser, in a SwiftUI-hosted WKWebView and in a Kotlin Android WebView. The native bridge passes bounded messages through the existing Lean ABI when available. The standalone web verifier uses Web Crypto and the published transcript. This gives the project a second implementation for differential tests. The reference exercise creates its own keys and plaintext in one process and exercises the real wire format. Its local signers represent the roles of an election, without providing independence between those roles.

## Run the voting desk

| Target | Run from the repository root | Verifier in the supplied build |
| --- | --- | --- |
| Browser | Run `make web` and open `build/web/ui/web/index.html` on disk in a current browser with Web Crypto. The scripts, fonts and signed example are bundled. | Independent TypeScript verifier. |
| SwiftUI on macOS | Run `scripts/build-swift-desk.sh macos`, then open `build/SafeVote Desk.app`. Keep this checkout and its pinned Lean runtime in place. | Native Lean through the public C ABI. |
| SwiftUI on iOS Simulator | Run `scripts/build-swift-desk.sh ios-simulator` on Apple silicon, then `xcrun simctl install booted "build/ios-simulator/SafeVote Desk.app"` and `xcrun simctl launch booted org.safevote.practice`. | Bundled web verifier. The Swift bridge selects Lean when the target includes a linked CSafeVote module. |
| Kotlin on Android | Open [the Android project](kotlin/) in Android Studio, or use Gradle 8.10.2, JDK 17 or 21 and SDK 35 to run `gradle -p ui/kotlin assembleDebug`. Install the generated APK on an emulator or device with a current WebView. | Bundled web verifier. The Kotlin bridge selects Lean when matching native and JNI libraries are packaged for the device ABI. |

On a new practice ballot the desk creates a fresh, temporary election. On **Receipt**, choose **Check example receipt** to verify a separately generated record. The bundled [closing receipt](../examples/remote-v1/remote-receipt.json) and [result](../examples/remote-v1/remote-result.json) can also be imported from disk. For a practice receipt you want to check after reopening the app, keep the fingerprint shown under **Election details** independently of the receipt file. New practice elections always get a new fingerprint. The voter screens accept public receipts, closing histories and results.

To follow a receipt from casting through close, save it while voting is open. After closing the practice election, use **Save closing history** on Result. Reopen the original receipt on the same phone, then choose **Add closing history**. The verifier checks the witness signatures, the saved snapshot against the closing history, and the original signed position. The receipt for a replaced ballot still proves admission at its own position. A contradictory slot or a shorter close yields evidence for a dispute.

The cast and count flow has been exercised in Chromium, macOS WebKit with the Lean bridge, an iPhone simulator running iOS 27 and an Android API 35 emulator.

`make ui-test` checks the browser implementation against the Lean executable, including an actual cast, challenge, replacement and close. With Playwright Core and a Chromium browser available, `BROWSER_BIN=/path/to/chromium node tests/desk-browser.ts` exercises the controls, file import/export and narrow layout. Alternatively set `CHROMIUM` to the executable and run `make desk-browser-test` to install the locked browser tools automatically. The browser test also checks that the desk makes zero HTTP requests. These tests cover functional behavior. Human accessibility and usability studies are a separate milestone.
