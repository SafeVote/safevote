# Private arithmetic in the Chromium Wasm compiler

Chrome for Testing 159.0.8154.6 on macOS 27.2.1 arm64 compiled the private HACL* reactor with both V8 Liftoff and TurboFan. Each compiler emitted code for all 41 functions checked by the SafeVote routing gate. Following direct Wasm calls from the HACL* exponentiation, multiplication and reduction entry points added 28 functions beyond those 41. The [69-function report](results.json) records the instruction-byte length that each compiler reported for each body.

| HACL* 4096-bit function | Wasm index | Liftoff bytes | TurboFan bytes |
| --- | ---: | ---: | ---: |
| Multiplication | 9799 | 304 | 240 |
| Reduction with precomputed context | 9805 | 704 | 600 |
| Modular exponentiation with precomputed context | 9806 | 212 | 172 |

These lengths describe the named function bodies individually. A call to another function adds further work. The browser printed zero native instruction lines for either tier. Byte lengths alone supply no evidence about secret-dependent branches, loads, registers, stack spills or erasure.

The three kernel entry points reach 38 defined Wasm functions through direct calls. Their static call graph includes the WASI process-exit import and 14 indirect call sites in five libc output and termination helpers. The report gives each unresolved count by function index. Static reachability includes error-handling paths. This compilation measurement calls no voting operation and supplies no ballot, seed or secret. It records no runtime call frequencies or native addresses. WebKit, mobile engines, interruption of a live private operation and whole-process cleanup remain outside this run.

## Repeat the measurement

The input was the 3,969,865-byte draft from the [private memory measurement](../../../wasm/README.md#private-draft-memory-budget), SHA-256 `1bac5bf0e8452650b1d4e4070aa226c003d47fbec38be536ad88d8a7310ec113`. The project Playwright lock supplied version 1.65.2 and headless-shell revision 1255. Both tier measurements use fresh browser profiles and compile the exact embedded bytes. The [measurement script](../../../wasm/measure-browser-code.py) rechecks the pinned SDK disassembly and hash-bound linker map before matching browser records to Wasm indices. It rejects a different browser version, a missing selected function or a duplicate selected compiler record.

From the repository root, install the locked test dependencies and headless shell. Supply `chrome` as the path to that downloaded executable and `wasm` as the path to the draft with its retained map. Use the SDK from the same build.

```sh
npm ci --prefix tests --ignore-scripts
tests/node_modules/.bin/playwright-core install chromium-headless-shell
wasm=build/wasm/draft.wasm
digest=$(shasum -a 256 "$wasm" | awk '{print $1}')
python3 -IB wasm/measure-browser-code.py "$wasm" \
  "build/wasm-maps/draft.wasm.$digest.map" "$WASI_SDK_PATH/bin/llvm-objdump" "$chrome" \
  > browser-code.json
```

Use `python3 wasm/build.py --fetch --draft --keep-link-map` to produce a fresh local draft/map pair for a new revision. Compare the recorded module, linker-map, browser version and executable digests before comparing measurements across builds.
