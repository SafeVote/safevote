# Measure ballot preparation through the local proof check

This benchmark measures the Format 1 reference sealer. For Format 2, use the [private draft device test](README.md#time-a-private-test-ballot-on-a-phone). Run from the repository root using the [Wasm build prerequisites](README.md#build) and a Chromium-family executable in `CHROMIUM`. The first command builds `safevote-reference`, the Wasm module and benchmark dependencies. The benchmark sends its synthetic sealing fixture to `safevote-reference private-box` on stdin. The remaining commands reuse them.

```sh
make wasm-seal-benchmark
node wasm/benchmark-seal.ts --contests 2 --choices 3 --trials 3
make browser-engines
SV_ENGINE=webkit node wasm/benchmark-seal.ts --contests 16
```

## Compare HACL* with portable Lean

`make wasm-hacl-compare` creates `build/device/seal-hacl-2.html` and `build/device/seal-hacl-16.html` and tests them in Chromium and WebKit. Each self-contained page can run either backend first. It reports times and peak linear memory capacity for separate sealing and checking workers only after both ballots match native Lean. Capacity excludes browser and JavaScript memory. Reload between trials and keep the page visible. The single-module commands below use portable Lean by default.

## Run on a device

Run `make wasm-seal-device` to generate `build/device/seal.html` and print its SHA-256. For a shorter run use `make wasm-seal-device SEAL_BENCH_ARGS="--contests 2"`. Each build replaces that one file. Use the [same transfer and measurement procedure](benchmark-recount.md#test-on-a-device) as the recount test. The page is separate from the voter site and runs one synthetic trial per reload. No browser tooling is needed on the device.

The page sends a fixed election, marks and public test draws to the [Lean worker client](client.ts). It times preparation and a second worker’s independent proof check. A result appears only if both complete replies agree byte for byte with successful native Lean replies. The JSON includes the fixture shape, Wasm digest and timings. It excludes the ballot and draws. **Never use this page to vote.** The fixed draws are part of the synthetic request. Browser randomness stays untouched. The test establishes neither entropy quality nor constant-time execution.

`make wasm-seal-device-test` runs the generated file offline in desktop Chromium and WebKit. It checks the two workers, native match, report fields and that the browser random source stays unchanged. A second run with workers disabled must give no timing report. Time starts after the election is loaded and excludes voter interaction, credential authorization and delivery.

An earlier desktop run of the 16-contest page through the retired voter adapter took 12.19 seconds to prepare and 5.49 to check in Chromium, compared with 9.99 and 5.25 in WebKit. Both matched native Lean. The sealing and recount pages use the same [Format 1 reference reactor](README.md#format-1-reference-tests). That measurement covered one synthetic `sv-box-1` ballot. It cannot establish compliance with Format 2 device or ballot budgets.

## Try the experimental fixed-base build on a device

Run `make wasm-fixed-device` to build and test two separate standalone pages.
Use `build/device/seal-fixed-2.html` for two contests and
`build/device/seal-fixed-16.html` for sixteen. Both use two named options and
one blank per contest. The build leaves the portable module and
`build/device/seal.html` alone. **These pages contain experimental code and
predictable draws. Never use them to vote.**

Check the printed HTML digest after transfer using the [offline device
procedure](benchmark-recount.md#test-on-a-device). Confirm the experimental
warning and contest count before starting. The report identifies the fixture
as `seal-fixed` and the backend as `fixed-base`. Its `wasmSha256` identifies
the embedded reactor. Compare the same contest count on the same device,
alternating which build runs first and reloading between trials. Keep these
developer pages separate from the voter site.

The build passes its temporary module and SHA-256 to
`node wasm/benchmark-seal.ts --device --module PATH --fixed-device SHA256 --contests N`.
The digest checks that the supplied bytes match the trusted build. It cannot
identify the arithmetic backend of an arbitrary module. The offline check
`node wasm/test-device.ts seal-fixed N SHA256` verifies the warning, the
report and the module bytes sent to both workers. The test copies those
bytes for inspection, so use fresh, uninstrumented page loads for timings.

## Desktop comparison

Each sample is **one** synthetic `sv-box-1` ballot. The default has 16 contests, two named choices each and a blank in each, for 48 encrypted selections. Use 1–16 contests, 2–31 named choices and at most 128 selections including blanks. The [election reader](../SafeVote/Box/Protocol.lean) enforces these limits. The 28- and 100-contest workloads belong to [the format 2 draft](../docs/spec/06-ballot.md#69-bounds-on-the-voters-device). Several small ballots cannot establish the cost of one larger ballot.

The [benchmark](benchmark-seal.ts) loads the worker client into fresh offline browser pages, alternating the two Wasm builds when a portable comparison is requested. It varies the contest labels and size of the public example and recomputes its pin. Both paths use the same predictable public test draws. Never use them to cast a vote. Every unsigned ballot must match the native Lean response byte for byte, and the local check must return the expected number of ciphertexts. A refusal or mismatch stops the run.

The report records the browser version, CPU, Wasm size and SHA-256, native ballot digest and individual wall times in milliseconds. `sealMs` measures the [worker client’s seal call](client.ts), including any worker startup, and `checkMs` measures the required `checkBody` call. `totalMs` measures both together. Timings exclude initial browser and page loading, downloading assets, opening the election, sourcing real entropy, a voluntary challenge, signing and submission. Native Lean runs before the browser starts. The proof-check timing includes comparing the seal reply with the expected bytes.

Use `--module PATH` only for a trusted local module compatible with the checked-out worker client. Use `--trials` for 1–20 paired samples. Keep the hardware, browser, worker revision and fixture fixed when comparing arithmetic backends. Desktop timings cannot establish phone performance, memory safety or constant-time execution.
