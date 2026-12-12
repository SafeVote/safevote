# What happens to a ballot in private memory?

A voter’s device holds the choices and random seed while preparing a ballot. We followed these values through the [browser worker](browser-copies.md) and the native clients at [a927f2cb](https://github.com/SafeVote/safevote/tree/a927f2cb). This is the [ARITH-02 investigation](../../work-evidence.md#arith-02-finish-checklist). The checkout used for the native comparison, `dc2cb33c`, adds three documentation changes to that revision. The later test probes are separate from the binaries under review.

## Results by target

| Target | Observed | Still required before use with real keys |
| --- | --- | --- |
| [Chromium arm64](chromium-run.md) and [WebKit arm64](webkit.md) on macOS | The actual draft module completed a signed example in both browsers. The exact 32-byte synthetic seed was present at entry, absent when review appeared, and all 10,354,688 linear-memory bytes were zero before the final response. | [ARITH-14](../../open-work.md#arith-14) covers runtime dispatch, engine-owned copies, physical stack, registers and hard termination. |
| [macOS arm64 library](macos.md) | Pausing and resuming each operation reached the 16 KiB wipe. Termination at the same point prevented that cleanup. Saved registers and a stack canary occupied 40 bytes outside the observed wipe. | [ARITH-15](../../open-work.md#arith-15) covers unsampled runtime and caller copies, register contents, spills and process exit. |
| [Linux x86-64 library](linux.md) | The linked private library calls the scratch clear after power, product and reduction. See the report for the binary and caller checks on both Ubuntu releases. | [ARITH-15](../../open-work.md#arith-15) covers dynamic observations during arithmetic, including an interrupted operation and process exit. |
| [iOS and Android](phones.md) | The six paths cover each browser, app WebView and native library. The report traces ownership from the client sources. | Physical observations remain under [DEVICE-04](../../open-work.md#device-04), [DEVICE-08](../../open-work.md#device-08), [DEVICE-09](../../open-work.md#device-09) and [DEVICE-10](../../open-work.md#device-10). |

The [synthetic interruption test](retirement.md) compares ordinary returns with traps inside each kernel and just before the wipe. All 24 desktop cases cleared the disposable worker’s three pages. A synchronous trap returns control to JavaScript. Hard termination can skip cleanup altogether. A search for an exact seed pattern also misses partial, converted or derived copies. The [ownership review](browser-copies.md) records these limits at each step. All targets still require [independent qualification](../../open-work.md#shared-06).

## Which browser calls can touch private arithmetic?

The [compiler report](chromium.json) records both Liftoff and TurboFan sizes for all 279 Wasm bodies reached by following direct calls from the 41 checked functions. Both compilations used the same 4,071,813-byte module as the worker observations. There are four direct imports, covering the environment, clock and exit. Neither tier printed native instruction lines. Code size cannot establish constant-time execution.

The [earlier report](../browser-code-27119d74/README.md) identified 14 indirect calls under the three HACL* kernels. The [linked size check](kernel.md) accounts for all 14 again at the new offsets. They occur only on a diagnostic path. Its length check uses 32 words against a bound of 1,073,741,823 for every supported operand. The other 442 sites appear when the search also starts in the Lean and adapter callers.

| Wasm callers in this binary | Indirect sites | Disposition |
| --- | ---: | --- |
| Lean application and currying helpers, indices 15–17, 19 and 22–35 | 426 | Function arguments drive dispatch. The [selector check](../../../wasm/check-draft-routing.py) checks the initial table entry for one closure. Dynamic targets and downstream calls remain under ARITH-14. |
| Lean release, persistent objects, task and initialization helpers, indices 111, 116, 121 and 237 | 5 | Runtime callbacks. ARITH-14 must identify which execute and which copies they can retain. |
| C++ streams, initialization, locale and allocation, indices 42, 46, 9989–9991, 10047, 10238 and 10431 | 10 | Runtime dispatch. ARITH-14 must distinguish executed paths from unused alternatives. |
| libc output and exit, indices 10457, 10505, 10514, 10515 and 10554 | 14 | Excluded for the three fixed kernel calls by the size check above. Other paths into the same helpers remain under ARITH-14. |
| libc `__overflow`, index 10507 | 1 | Outside the three kernel graphs. Runtime reachability from other callers remains under ARITH-14. |

The JSON lists each indirect site by caller as a pair of Wasm file offset and function type index. Each function also lists its direct targets. Traversal stops at an indirect call. Static reachability counts possible call sites, so the table cannot tell how often a call ran. The graph applies to WebKit when it loads these same bytes. Its execution tiers require [separate evidence](webkit.md).

## Repeat the checks

Run `make wasm-draft-device-test` for the installed module and `make wasm-hacl-retirement-test` for the disposable probes. To repeat the compiler measurement use the pinned WASI SDK, the project’s locked Playwright headless shell and the [build prerequisites](../../../wasm/README.md). Set `chrome` to that shell’s executable.

```sh
python3 -IB wasm/build.py --fetch --draft --keep-link-map
wasm=build/wasm/draft.wasm
digest=$(shasum -a 256 "$wasm" | awk '{print $1}')
python3 -IB wasm/measure-browser-code.py "$wasm" \
  "build/wasm-maps/draft.wasm.$digest.map" "$WASI_SDK_PATH/bin/llvm-objdump" "$chrome" \
  > browser-code.json
```

On macOS 27.2.1 arm64 the SDK disassembler had SHA-256 `8f0cfdff983825584f59ae77a94bb5e32e2395a3438633e720ce88a45cea5825`. Two runs against the same linker map gave identical reports. A fresh link can change temporary paths in the map. Check the module digest before comparing function indices or offsets. The [measurement tool](../../../wasm/measure-browser-code.py) requests serial compilation and captures terminal output. A pipe lost the final 49 compiler records on the first trial. [Regression tests](../../../tests/test_browser_code.py) require complete records and preserve repeated indirect sites.
