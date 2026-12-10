# Compare two public election records offline

This developer preview checks the bounded Format 2 integer profile. It
runs the Lean verifier in a WebAssembly worker. The page opens from disk,
with no server, sign-in, installation or external assets. Use synthetic
evidence only. The current voter site uses a different record format.

![Offline comparison of two election records](../../docs/screenshots/compare-records.png)

## Try it

From the repository root, with the [development tools](../../docs/development.md)
and [Wasm prerequisites](../../wasm/README.md) installed, run

```sh
make wasm-compare comparison-examples
```

The build may download tools. Open `build/wasm/compare.html` in a browser.
The examples command prints paths in a fresh `build/comparison-…` folder.

1. In its `svt` folder, open `pins.json`. Choose **SVT1** and **Test**.
   Copy `definitionPin` into **Definition digest** and `electionCode`
   into **Election code**. The example provides its own test pins.
2. Choose `original.svt` and `renewed.svt`. Select **Compare records**.
   The same signed entries have a later final witness signature on the
   second copy. Compare the final witness times side by side.
3. Replace the second file with `different-count-order.svt`. Each copy
   passes its own recount. The signed order of the count rows differs.
4. Select **Clear all**. Choose **SVX1**, **Test** and the pins from
   `svx/pins.json`. Compare `original.svx` with `different-decision.svx`.
   The totals agree but ballot review differs. Try `wrong-total.svx`
   next. One record fails verification, so there is no comparison.

Use the individual files here. The `.pair` files are for the [CLI](../../docs/spec/checkpoint-times.md).
Each input must be nonempty and at most 16 MiB. Both histories must
match the chosen mode and the same independently authenticated pins.
The page never switches formats after a refusal.

## What the screen knows

The log origin identifies the election log. It cannot identify the
operator who delivered a copy. The source labels come from the person
reviewing the records. The time a file was picked comes from this
device. Neither is signed. The signature times describe what the named
signers attested. Agreement does not establish freshness, independent
delivery or the eligibility of a person outside the published record.

A new comparison starts a fresh worker. Cancel stops the current read or
worker. Changing an input removes the previous result. Replacing a file
clears its old label. The page writes no files or browser storage. Verify
the standalone page itself through a trusted channel before relying on
it. Its embedded content policy alone cannot authenticate a copied page.

## Tests

`make wasm-compare-test` runs the [session tests](test-session.ts) and
the [offline browser tests](test-browser.ts) in Chromium and WebKit.
The [host](host.tsx) owns the files, clock and worker. The [session](session.ts)
handles validation, cancellation and results. The [Solid view](view.tsx)
renders those results using the shared components and English catalogue.
