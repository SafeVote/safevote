# Measure ballot preparation through the local proof check

Run from the repository root using the [Wasm build prerequisites](README.md#build) and a Chromium-family executable in `CHROMIUM`. The first command builds the native library, Wasm module and benchmark dependencies. The remaining commands reuse them.

```sh
make wasm-seal-benchmark
node wasm/benchmark-seal.ts --contests 2 --choices 3 --trials 3
make browser-engines
SV_ENGINE=webkit node wasm/benchmark-seal.ts --contests 16
```

Each sample is **one** synthetic `sv-box-1` ballot. The default has 16 contests, two named choices each and a blank in each, for 48 encrypted selections. Use 1–16 contests, 2–31 named choices and at most 128 selections including blanks. The [election reader](../SafeVote/Box/Protocol.lean) enforces these limits. The 28- and 100-contest workloads belong to [the format 2 draft](../docs/spec/06-ballot.md#69-bounds-on-the-voters-device). Several small ballots cannot establish the cost of one larger ballot.

The [benchmark](benchmark-seal.ts) loads the voter scripts into fresh offline browser pages, alternating the order of the Wasm and classic paths across trials. It varies the contest labels and size of the public example and recomputes its pin. Both paths use the same predictable public test draws. Never use them to cast a vote. Every unsigned ballot must match the native Lean response byte for byte, and the local check must return the expected number of ciphertexts. A refusal or mismatch stops the run.

The report records the browser version, CPU, Wasm size and SHA-256, native ballot digest and individual wall times in milliseconds. `sealMs` measures the [voter’s prepare call](../remote/client.tsx), including any worker startup, and `checkMs` measures the required `checkBody` call. `selfCheck` distinguishes the existing TypeScript function from the Wasm adapter’s replacement. `totalMs` measures both together. Timings exclude initial browser and page loading, downloading assets, opening the election, sourcing real entropy, a voluntary challenge, signing and submission. The browser timings do not include native comparison.

Use `--module PATH` only for a trusted local module compatible with the checked-out voter adapter. Use `--trials` for 1–20 paired samples. Keep the hardware, browser, adapter revision and fixture fixed when comparing arithmetic backends. Desktop timings cannot establish phone performance, memory safety or constant-time execution.
