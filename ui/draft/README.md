# Practice a Format 2 ballot offline

Run `make wasm-practice` at the repository root, then open
`build/wasm/draft.html` directly in a browser. The build needs the
[Wasm toolchain](../../wasm/README.md#build). The finished page needs
local file support, blob workers, WebAssembly and WebCrypto. It carries
the module, public synthetic election, fonts and license notices with it.

1. Choose **Start practice**, **Practice with a correction** or
   **Practice with a new voting key**. Lean checks the built-in election,
   test credential and witnessed history. There is no sign-in.
2. Pick an answer or explicitly skip. The signed test election displays
   “no” above “yes”. Nothing is selected by default.
3. Review the ballot. The browser draws a fresh seed. Lean checks the
   [displayed presentation and selections](../../docs/spec/private-choices.md#interactive-selection),
   seals the ballot and checks the result in a dedicated worker.
4. Edit to discard the draft and return to your choices. Review again
   to prepare a new draft. **Check for updates and finish** discards the
   draft before a separate worker checks both signed histories.
5. In the correction exercise, “Measure” becomes “Corrected measure”
   and the underlying option columns change. All answers, including skips,
   are cleared. Choose again and review the new ballot.
6. In the new-key exercise, Lean checks the [replacement credential](../../docs/spec/private-choices.md#explicit-credential-replacement)
   against the later history. The page clears your answers and waits.
   Choose **Use new practice key** to start over with a blank ballot.
   A fresh worker must reproduce the checked presentation byte for byte.
   You can leave without restarting.

An unchanged presentation ends practice. Nothing is signed or submitted.
The key exercise uses public test credentials. It issues no key and
cannot establish possession of a private key.

Both histories are bundled in the file. The [continuity check](../../docs/spec/private-choices.md#checking-a-later-history)
can reject a rollback, but it cannot tell whether a newer history exists.

Switching away clears the practice session when the page receives the
[background event](../../wasm/README.md#private-format-2-review).
There is no saved draft, recovery link, tracker or receipt. Use fictional
choices only. No secure erasure or constant-time execution is promised.

## Boundaries and checks

The [host](host.tsx) owns entropy and the worker. The [session](session.ts)
keeps the original presentation bytes separate from the plain state sent
to the [Solid view](view.tsx). The review shows the same immutable names
supplied to Lean. It does not decrypt the draft or independently prove
that a device displayed the intended choices. No service is contacted.
The [fixed timing test](../../wasm/README.md#time-a-private-test-ballot-on-a-phone)
separately reproduces a known signature and submission from public test data.

`make wasm-practice-test` runs the [session cases](test-session.ts) and the
[shipped page](test-browser.ts) in offline Chromium and WebKit. The tests
cover editing, explicit abstention, cancellation, stale async results,
signed amendments, an explicit restart after key replacement, a mandatory
second review, foreground loss, missing randomness, accessibility and worker disposal.
`make screens-test` covers the [practice stories](../storybook/stories/draft/practice.stories.tsx).
