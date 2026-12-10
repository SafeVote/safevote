# Measure a Format 2 recount

Run `make benchmark` with the [developer prerequisites](development.md) and Chromium installed. Set `CHROMIUM` to the browser executable if needed. The default sample has four synthetic ballots. To try multiple sizes or WebKit, run

```sh
make benchmark TALLY_SIZES="4 16 64"
make browser-engines
SV_ENGINE=webkit make benchmark
```

The [generator](../tests/generate-views.ts) builds a fresh signed SVT1 record and checks the native Lean answer against the synthetic election. The [benchmark](../wasm/benchmark-tally.ts) opens a fresh worker offline for each size. It prints a result only after the entire browser report agrees byte for byte with native Lean. Supply up to eight sizes from 1 through 64.

Each JSON line reports the browser and version, ballot count, evidence length, hashes of the evidence and module, worker initialization time and verification time in milliseconds. The benchmark allows ten minutes per step and flags operations that exceed the usual 30-second limit. Record generation and browser automation are outside the timed intervals.

These are [recount measurements](shared-core.md#format-2-integer-recount). They do not measure sealing, signing, admission, closure or sustained service capacity. The [hosted capacity exercise](hosting.md) calls for concurrent submissions, recovery and independent readback under a realistic arrival pattern. The retired Format 1 benchmark used a different election, implementation and workload. Its measurements remain in Git history.
