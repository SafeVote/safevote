# Private ballot preparation in Chromium on macOS

Three offline trials completed on December 12, 2026 (02:09 UTC). Chromium displayed the synthetic replacement voter's ballot, prepared the encrypted choices, checked the tracker and signing input, then verified the fixture signature and reproduced the expected submission bytes. Playwright observed six dedicated workers across the three trials. Only the local file and worker blobs were requested. The signature was supplied by the fixture. [Device test page](../../../wasm/draft-device.ts) · [Draft checks and timing boundaries](../../../wasm/draft-page.ts)

A separate Chromium run exercised the voter-facing named-selection entry point on the same installed binary. `SV_ENGINE=chromium node wasm/test-draft.ts` passed. It prepared a selection by name, checked the review and finished the signed submission through the worker, and exercised refusal, cancellation and one-shot use. The measurements below come from the three device-page trials. [Named-selection regression](../../../wasm/test-draft.ts)

## Measured artifacts

| Item | Value |
| --- | --- |
| Machine | Apple M5 Max, arm64, 128 GiB RAM, macOS 27.2.1 (26B131) |
| Engine | Chromium Headless Shell 159.0.8154.6, revision `98a2592026af8d673b9fa83b626ac68bdf4ae78a`, V8 15.9.128.1 |
| Driver | Playwright 1.65.2, browser revision 1255, Node 24.24.0 |
| Chromium executable SHA-256 | `605805a90bbf1ed37d35929c086a829a7b4e67d4324032e813853de61d0b7170` |
| Installed draft.wasm SHA-256 | `3d05498954287332cc92fc6fe2861a445393df42ef4521eacbb5d6bdb58ba259` (4,071,813 bytes) |
| Offline build/device/draft.html SHA-256 | `293b0b7b4817b005940d71b671fcd29b71c2a100c014c43e3070791203ec0a2a` |

The run used the existing module and page. The page's report identified the same module hash computed from disk. The checkout was `dc2cb33c`. The draft page, worker and fixture sources matched `a927f2cb`.

## Memory and elapsed time

Each trial started a fresh display worker and a second worker for preparation and completion. The following capacities were identical across all three trials. Wasm linear memory grows in 65,536-byte pages and includes space the allocator has freed. These figures establish how much linear memory a worker reserved for this workload. [Worker measurements](../../../wasm/draft-device-memory.ts)

| Measurement | Initial | After display | After prepare | After finish | Largest single worker |
| --- | ---: | ---: | ---: | ---: | ---: |
| Linear memory (bytes) | 8,716,288 | 10,092,544 | 10,092,544 | 10,354,688 | 10,354,688 |

| Milliseconds | Minimum | Median | Maximum |
| --- | ---: | ---: | ---: |
| Display | 1,461 | 1,466 | 1,513 |
| Prepare | 1,911 | 1,915 | 1,918 |
| Finish | 1,813 | 1,818 | 1,819 |
| End to end | 5,190 | 5,194 | 5,250 |

A DevTools session on the page sampled `Runtime.getHeapUsage` every 250 ms (63 samples during the trials, plus the endpoints). The page's V8 isolate began with 7,840,196 bytes used of 8,814,592 allocated and ended with 2,403,104 used of 4,128,768. The sampled maxima were the starting values. Worker JavaScript heaps, browser-process RSS, native stacks, spills and the contents of freed memory were outside this measurement. Capacity and elapsed time cannot establish erasure or constant-time execution.

To repeat the measurement on retained artifacts, check both file hashes, open the pinned Chromium executable with a fresh offline Playwright context and load `build/device/draft.html` at 320 × 720. Select **Run 3 tests**, wait for completion and read **Test details**. The report should show `matched: true`, the pinned Wasm hash and three capacity samples. To collect page heap readings, attach DevTools to the page before clicking and poll the same command until completion. Timing includes the effect of sampling and other work on the machine.
