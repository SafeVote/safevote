# Observe a streamed Lean recount in a browser

This probe measures the Format 1 reference reader. For Format 2, use the [signed recount profiler](README.md#profile-the-signed-recount-locally). Run the probe from the repository root. It accepts only the committed synthetic example (`sample`, the default) or the deterministic six-admission test case (`interleaved`, seed 42). It cannot select an external record. Use a trusted local Wasm build and the matching native Lean executable, `safevote-reference`.

```sh
CHROMIUM=/path/to/chromium make wasm-recount-benchmark
make browser-engines
SV_ENGINE=webkit node wasm/benchmark-recount.ts
SV_ENGINE=webkit node wasm/benchmark-recount.ts interleaved
```

## Test on a device

Run `make wasm-device` to write `build/device/recount-sample.html`. For six synthetic admissions use `make wasm-device RECOUNT_FIXTURE=interleaved`. The builder prints the file’s SHA-256. It embeds the public example, native reference verdict, Wasm module and the same measurement function used by Playwright. Nothing is installed in the voter site.

1. Transfer the file from a trusted build and check its digest independently. Use a browser that runs local HTML with workers. A phone’s document preview may disable scripts. If necessary, serve the unchanged page from a trusted test origin, then disconnect after loading it.
2. Keep the browser in front, tap **Run device test** once and wait for both cancellation checks. Reload between trials. An incomplete run gives no verified result. The page accepts no voter data, makes no network requests and saves no results.
3. Copy the JSON manually. Alongside it record the device model, operating system, browser version, power settings and whether this was a first or repeat load. Repeat at least three times per fixture. Collect process memory and actual worker CPU cessation independently using platform tools. The browser reports only Wasm linear memory and the time until the host observes cancellation.

`make wasm-device-test` opens this exact file offline in desktop Chromium and WebKit at 320 CSS pixels. It checks the native match, three worker terminations, layout and absence of network requests. A narrow desktop window does not measure phone performance.

### Desktop checks of the portable page

In a historical run with the [Format 1 module](../docs/shared-core.md#historical-format-1-measurements) starting `7dee0165`, the sample completed in 3.73 seconds in desktop Chromium and 3.53 in desktop WebKit. The six-admission example took 5.65 and 5.49 seconds respectively. Peak linear memory rounded to 8.6 MiB in all four runs. Both cancellation checks passed each time. These are individual integration runs under concurrent load. They describe that module and those desktop runs. Collect fresh timings on phones before setting a device budget.

## Reading the results

The script compiles the browser client in memory. Only the test page adds a startup marker and a linear memory reading to the worker protocol. A third run marks the arrival of a long chunk inside the worker. The probes are confined to the benchmark page. Each run must reproduce the native Lean verdict byte for byte, acknowledge every chunk in order, and cancel a second recount cleanly. A 120-second watchdog bounds each browser operation.

Both reports include the module digest, fixture and byte counts. The automated report also includes the engine and version. To interpret it, use these definitions.

- `bootMs` measures from the call to receipt of the worker's first marker. It includes worker creation and message delivery. `readyMs` runs from the same start through Wasm compilation or cache lookup, initialization and the first request for input.
- Each `progress` entry records cumulative bytes consumed and released when the worker asks for more. Times are elapsed milliseconds since the call. An acknowledgement may split a row. Only the final verdict establishes verification.
- `initialLinearBytes` is the capacity at the first input request. `peakLinearBytes` includes the final reply. The single instance's linear memory only grows, so this captures its peak capacity. JavaScript heap, resident memory and browser overhead are outside this measure.
- `totalMs` ends when the successful call returns. Native verification, input preparation and browser launch happen outside the measurement.
- `cancel` uses a fresh worker and aborts after the first acknowledged chunk. The probe checks that the rejection carries the exact abort reason, no further bytes were requested and the client called `terminate()` once. `abortToRejectionMs` measures host response at this boundary. It cannot establish when the browser released memory or stopped CPU work mid-proof.

- `busy` identifies the slowest acknowledgement interval in the successful run and records its one-based chunk number in `feed`. It starts a fresh worker, waits for that chunk to arrive in the worker and schedules cancellation 50 ms later. The probe fails if the chunk has already been acknowledged, if there is a final verdict, or if no baseline interval reached 200 ms. `markerToAbortMs` starts at the page’s receipt of the marker. The test observes an outstanding feed and host rejection. It cannot locate the particular Wasm instruction interrupted or measure when the OS recovers CPU and memory.

These are single instrumented observations. Caching, timer resolution and other workloads affect them. Repeat separately on the target device before drawing performance conclusions.
