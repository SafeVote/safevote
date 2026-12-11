# Compare two public election records offline

This developer preview checks the bounded Format 2 integer profile. It
runs the Lean verifier in a WebAssembly worker. The page opens from disk,
with no server, sign-in, installation or external assets. Use synthetic
evidence only. The [hosted poll](../../docs/organizer.md#run-a-complete-format-2-test-election)
produces an SVT1 record. The comparison tool also accepts SVX1 records
from elections with rule changes.

![Offline comparison of two election records](../../docs/screenshots/compare-records.png)

## Try it

From the repository root, with the [development tools](../../docs/development.md)
and [Wasm prerequisites](../../wasm/README.md) installed, run

```sh
make wasm-compare comparison-examples
```

The build may download tools. Open `build/wasm/compare.html` in a browser.
The examples command prints paths in a fresh `build/comparison-…` folder.

Choose **English** or **Español** at the top of the page. Switching languages keeps the files, source labels, time limits and result. Each time you open the checker it starts in English.

Para comparar los registros en español, selecciona **Español** en la parte superior. Puedes cambiar de idioma sin perder los archivos seleccionados, las etiquetas de las fuentes, los límites de tiempo ni el resultado.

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

## Check witness signing times

Use **Clear all** and choose **SVT1** and **Test**. Enter the pins from
`quorum/pins.json` and select `quorum/original.svt` and
`quorum/two-quorums.svt`. Turn on **Check witness signing times**.
Use the synthetic reference time `1800000022`, allow `10` seconds before
and `0` after, then compare. The records agree. On the second copy only
one of the two required witnesses signed inside that window. Change the
last field to `1` and compare again. Both copies now meet the window.

This demonstration uses known test times. For an actual review, decide
on a trusted reference time and tolerances independently in advance.
The optional panel uses the [clock-only review](../../docs/spec/review-policy.md).
It accepts raw records. Signed operator deliveries use the separate
[client API](../../docs/clients.md#apply-a-review-policy).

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
renders those results using the shared components and the selected catalogue.

## Measure cancellation and retry

Run `make wasm-compare-benchmark COMPARE_TRIALS=3` for synthetic SVT1
and SVX1 comparisons in both desktop engines. Use 1–8 trials. The
[developer harness](benchmark.ts) instruments only its own browser
session. It cancels when the worker receives the two packets, observes
the termination call and return to idle, then retries with a fresh
worker and checks agreement. The output contains timing and memory
measurements without election data.

One desktop trial per engine on 10 December 2026 produced these
diagnostic samples with other tests running.

| Engine | Pair | Retry through agreement | Peak Wasm linear bytes | Cancel to idle |
| --- | --- | ---: | ---: | ---: |
| Chromium 158 | SVT1 | 5.81 s | 11,862,016 | 0.7 ms |
| Chromium 158 | SVX1 | 4.43 s | 13,631,488 | 0.4 ms |
| WebKit 27.2 | SVT1 | 5.75 s | 11,862,016 | Below timer resolution |
| WebKit 27.2 | SVX1 | 4.46 s | 13,631,488 | 1 ms |

The memory figure is the completed worker's linear buffer size. It
excludes input copies, JavaScript heap and browser overhead. Returning
to idle measures the page's response to cancellation. The operating
system can reclaim worker memory later. Measure physical phone memory,
repeated cancellation and sustained load separately.
