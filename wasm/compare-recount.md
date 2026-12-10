# Compare two local Wasm recount builds

Use this check to isolate a change to the portable Format 1 reference verifier. For Format 2, see [profiling the signed recount](README.md#profile-the-signed-recount-locally). Run it on a quiet machine with Node 24 or later and two **trusted**, uninstrumented `safevote.wasm` builds. Node WASI does not isolate untrusted code. Use matching compiler and SDK versions and record the source revisions and build options for each module. The script reports SHA-256 digests so you can identify the exact files tested.

From the repository root, with the [Lean toolchain](../lean-toolchain) installed, run

```sh
lake build safevote-reference
node wasm/compare-recount.ts /path/to/base.wasm /path/to/candidate.wasm 4
```

The final argument is an even pair count from 2 to 10, defaulting to 2. Each pair runs both builds sequentially. Order alternates between pairs to distribute the effect of load and temperature. Keep all samples. Compare each pair's candidate CPU time divided by its baseline CPU time, and report the range along with the raw samples. Varying pair ratios warrant more trials.

## What each build has to verify

[The harness](compare-recount.ts) accepts only the committed [synthetic election](../examples/box-1/), including its superseded receipt. It checks native Lean against the recorded successful verdict. It warms each compiled module once with the last tally changed and requires the same `wrong-total` refusal as native Lean. Each timed run uses a fresh instance, supplies the pin, receipt and complete record in chunks of at most 64 KiB, and requires the native verdict byte for byte after explicit end of input. The checks run before each timing row is printed. Matching these examples does not establish verifier equivalence for arbitrary inputs.

## What the measurements include

- `cpuMs` measures user and system CPU time on the calling thread. `wallMs` measures elapsed time for the same interval, including scheduling delays. Both include input copies, stream start, feeds and finish. They exclude module compilation, instance and runtime initialization, scratch allocation, result comparison and the refusal warm-up. Background compilation on other threads is outside the thread CPU figure. Previously reported process-wide CPU measurements can include it.
- `linearBytes` is the capacity of Wasm linear memory at the end of the call. It excludes the host and runtime's other allocations.
- The [developer profiler](README.md#profile-the-core-locally) measures a different case without a receipt. Its standalone modular power counter excludes joint public products and fixed subgroup checks. On the optimized portable path each joint product replaces two powers and each subgroup check replaces one. Also count the four-way selection checks and their shared key tables. Each selection replaces four joint products and two subgroup powers. Their summed times already include arithmetic within election validation. The linker probes see only calls across object files.
- For browser worker startup, message traffic, progress and cancellation use the [streaming benchmark](benchmark-recount.md). The Node comparison cannot predict browser latency on a voter's phone. It measures a public recount only. For ballot preparation include the [separate local check](benchmark-seal.md).
