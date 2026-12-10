# Measure ballot preparation through the local proof check

This benchmark measures the Format 1 reference sealer. For Format 2, use the [private draft device test](README.md#time-a-private-test-ballot-on-a-phone). Run from the repository root using the [Wasm build prerequisites](README.md#build) and a Chromium-family executable in `CHROMIUM`. The first command builds `safevote-reference`, the Wasm module and benchmark dependencies. The benchmark sends its synthetic sealing fixture to `safevote-reference private-box` on stdin. The remaining commands reuse them.

```sh
make wasm-seal-benchmark
node wasm/benchmark-seal.ts --contests 2 --choices 3 --trials 3
make browser-engines
SV_ENGINE=webkit node wasm/benchmark-seal.ts --contests 16
```

## Compare HACL* with portable Lean

After `make browser-engines`, run `make wasm-hacl-compare`. It builds both Format 1 modules and tests two self-contained pages in Chromium and WebKit. Use `build/device/seal-hacl-2.html` for two contests or `build/device/seal-hacl-16.html` for sixteen. Each contest offers two named options and a blank. The pages use fixed, public test draws and stay separate from the voter site.

To regenerate just one page with the existing builds, use one of these commands. The `--hacl-device` mode takes only the contest count and uses the two built modules.

```sh
node wasm/benchmark-seal.ts --hacl-device --contests 2
node wasm/benchmark-seal.ts --hacl-device --contests 16
```

1. Copy the HTML file to the device and check its SHA-256 against the value printed by the builder.
2. Open the file offline, choose which backend runs first and keep the page visible. Reload between trials and alternate the order.
3. Save the JSON report with the device model, operating system and browser version. The [comparison page](seal-pair-page.ts) shows results only after both runs match native Lean. It measures sealing and checking in separate workers. Peak Wasm linear memory excludes browser and JavaScript memory.

## Desktop comparison

Each sample is **one** synthetic `sv-box-1` ballot. The default has 16 contests, two named choices each and a blank in each, for 48 encrypted selections. Use 1–16 contests, 2–31 named choices and at most 128 selections including blanks. The [election reader](../SafeVote/Box/Protocol.lean) enforces these limits. The 28- and 100-contest workloads belong to [the format 2 draft](../docs/spec/06-ballot.md#69-bounds-on-the-voters-device). Several small ballots cannot establish the cost of one larger ballot.

The [benchmark](benchmark-seal.ts) loads the worker client into fresh offline browser pages, alternating the two Wasm builds when a portable comparison is requested. It varies the contest labels and size of the public example and recomputes its pin. Both paths use the same predictable public test draws. Never use them to cast a vote. Every unsigned ballot must match the native Lean response byte for byte, and the local check must return the expected number of ciphertexts. A refusal or mismatch stops the run.

The report records the browser version, CPU, Wasm size and SHA-256, native ballot digest and individual wall times in milliseconds. `sealMs` measures the [worker client’s seal call](client.ts), including any worker startup, and `checkMs` measures the required `checkBody` call. `totalMs` measures both together. Timings exclude initial browser and page loading, downloading assets, opening the election, sourcing real entropy, a voluntary challenge, signing and submission. Native Lean runs before the browser starts. The proof-check timing includes comparing the seal reply with the expected bytes.

Desktop runs use portable Lean by default. Use `--module PATH` for a trusted local module compatible with the checked-out worker client. Add `--compare-portable` to alternate that module with the default build. For example, after building both modules, run

```sh
node wasm/benchmark-seal.ts --module build/wasm-hacl/safevote.wasm --compare-portable --trials 4
```

Use `--trials` for 1–20 trials. Keep the hardware, browser, worker revision and fixture fixed when comparing arithmetic backends. Desktop timings cannot establish phone performance, memory safety or constant-time execution.
