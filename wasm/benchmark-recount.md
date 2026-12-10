# Observe a streamed Lean recount in a browser

Run this opt-in probe from the repository root. It accepts only the committed synthetic example (`sample`, the default) or the deterministic six-admission test case (`interleaved`, seed 42). It cannot select an external record. Use a trusted local Wasm build and the matching native Lean executable.

```sh
make build wasm browser-engines node_modules/.safevote-stamp
CHROMIUM=/path/to/chromium node wasm/benchmark-recount.ts
SV_ENGINE=webkit node wasm/benchmark-recount.ts
SV_ENGINE=webkit node wasm/benchmark-recount.ts interleaved
```

The script compiles the browser client in memory and runs it in an offline Playwright page. Only that page adds a startup marker and a linear memory reading to the worker protocol. The production bundle has no probes. Each run must reproduce the native Lean verdict byte for byte, acknowledge every chunk in order, and cancel a second recount cleanly. A 120-second watchdog bounds each browser operation.

The JSON includes the engine, version, module digest, fixture and byte counts. To interpret it, use these definitions.

- `bootMs` measures from the call to receipt of the worker's first marker. It includes worker creation and message delivery. `readyMs` runs from the same start through Wasm compilation or cache lookup, initialization and the first request for input.
- Each `progress` entry records cumulative bytes consumed and released when the worker asks for more. Times are elapsed milliseconds since the call. An acknowledgement may split a row. Only the final verdict establishes verification.
- `initialLinearBytes` is the capacity at the first input request. `peakLinearBytes` includes the final reply. The single instance's linear memory only grows, so this captures its peak capacity. JavaScript heap, resident memory and browser overhead are outside this measure.
- `totalMs` ends when the successful call returns. Native verification, input preparation and browser launch happen outside the measurement.
- `cancel` uses a fresh worker and aborts after the first acknowledged chunk. The probe checks that the rejection carries the exact abort reason, no further bytes were requested and the client called `terminate()` once. `abortToRejectionMs` measures host response at this boundary. It cannot establish when the browser released memory or stopped CPU work mid-proof.

These are single instrumented observations. Caching, timer resolution and other workloads affect them. Repeat separately on the target device before drawing performance conclusions.
