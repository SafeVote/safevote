# Practice a Format 2 ballot offline

**Can you change your answer after reviewing it?** Yes. Choose “yes”, review it, then try skipping the question instead. You’ll see exactly how each choice appears on the review screen.

You don’t need to sign in or connect to the internet. The page keeps your choices on this device and discards the draft when you finish. Nothing is signed or submitted, so there’s no tracker or receipt.

## Open the practice ballot

Open `draft.html` directly in your browser. To build the page yourself, install the [Wasm toolchain](../../wasm/README.md#build), run `make wasm-practice` at the repository root and open `build/wasm/draft.html`.

Keep the page visible while you practice. If you switch away and the session clears, start again. There’s no saved draft or recovery link.

## Try changing your answer

1. Choose **Start practice**. The sample question is called “Corrected measure”. You’ll see “no” above “yes”, with nothing selected.
2. Choose **yes**, then **Review ballot**. Check that the review shows “yes”.
3. Select **Edit choices**. Your answer is still selected. Choose **Skip this question** and select **Review ballot** again. The review should now say **Skipped**.
4. Select **Check for updates and finish**. When you see **Practice complete**, choose **Practice again** to repeat the exercise or **Back to start** to try another scenario.

## What if something changes?

Choose either exercise on the start screen. Answer the question, review your choice and select **Check for updates and finish**. Both exercises clear your earlier answer, even if you chose to skip.

**Practice with a correction.** Look for “Corrected measure” in place of “Measure”. Read the corrected question, choose again and review your new answer before finishing. This gives you a chance to reconsider instead of carrying an old answer into a changed ballot.

**Practice with a new voting key.** When you see **Your practice key was replaced**, choose **Use new practice key** to open a blank ballot. Make a fresh choice and review it before finishing. You can also choose **Back to start** without accepting the new key.

If you see **Practice stopped**, the page couldn’t complete a check. Select **Start again** for a fresh ballot.

## Boundaries and checks

The file includes the sample elections, signed histories, Lean WebAssembly module, fonts and license notices. The browser needs local file support, blob workers, WebAssembly and WebCrypto. No service is contacted.

- **Review.** The [host](host.tsx) draws a fresh seed for each review. Lean checks the [presentation and selections](../../docs/spec/private-choices.md#interactive-selection), seals the draft and checks the result in a worker. Editing discards that encrypted draft. The [session](session.ts) keeps the original presentation bytes separate from the state sent to the [Solid view](view.tsx). The review uses the same immutable labels supplied to Lean. It doesn’t decrypt the draft or independently prove what the device displayed.
- **Updates.** Finishing discards the draft before a separate worker checks both bundled histories. The [continuity check](../../docs/spec/private-choices.md#checking-a-later-history) can reject a rollback. It cannot tell whether a newer history exists elsewhere. The correction changes both the title and the underlying option columns.
- **Key replacement.** Lean checks the [replacement credential](../../docs/spec/private-choices.md#explicit-credential-replacement) against the later history. A fresh worker must reproduce the checked presentation byte for byte. The exercise uses public test credentials. It issues no key and cannot prove possession of a private key.
- **Privacy.** The session clears when the page receives the [background event](../../wasm/README.md#private-format-2-review). The software makes no guarantee of secure erasure or constant-time execution.

Run `make wasm-practice-test` for the [session cases](test-session.ts) and the [shipped page](test-browser.ts) in offline Chromium and WebKit. The tests cover editing, explicit abstention, cancellation, late replies, corrections, key replacement, a required second review, switching away, missing randomness, accessibility and worker disposal.

Run `make screens-test` to check the [practice stories](../storybook/stories/draft/practice.stories.tsx). The separate [fixed timing test](../../wasm/README.md#time-a-private-test-ballot-on-a-phone) reproduces a known signature and submission from public test data.
