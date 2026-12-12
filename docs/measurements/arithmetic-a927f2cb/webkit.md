# Private draft arithmetic in desktop WebKit

Playwright WebKit 27.2 on an Apple M5 Max completed a synthetic ballot review and returned the expected signed submission. The worker retained its Wasm instance during review. After a normal finish, every byte of its 10,354,688-byte linear memory was zero before it posted the result. The browser exposed no per-function JIT tier or native register state in this run. Those parts of the desktop WebKit review remain open. [ARITH-02 acceptance criteria](../../work-evidence.md#arith-02-finish-checklist)

## Target and artifact

The runs used macOS 27.2.1 build `26B131`, arm64, Node 24.24.0 and Playwright Core 1.65.2. Playwright launched its bundled WebKit revision 2388 headless, framework build `627.1.5+`. The synthetic fixture, worker and measurement page sources matched `a927f2cb`. The installed HACL* reactor was 4,071,813 bytes, SHA-256 `3d05498954287332cc92fc6fe2861a445393df42ef4521eacbb5d6bdb58ba259`. The tests used that existing file directly. [Synthetic fixture](../../../tests/draft-fixture.ts) · [Offline worker tests](../../../wasm/test-draft.ts)

| File under Playwright’s `webkit-2388/` | SHA-256 |
| --- | --- |
| `pw_run.sh` | `a85baad3d8c07173ac387a59b41500c382b21ed692afe0964d29aac247ccc63b` |
| `Playwright.app/Contents/MacOS/Playwright` | `fa4b55fdf8a43ae1f451b784870c627eedcdd3d395ef69ebaab57e086fecff5e` |
| `com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent.Development` | `b49494675b850caf2db512f07c52f88e04b3728b729178c01473da41903b1a68` |
| `WebKit.framework/Versions/A/WebKit` | `31104b690be5be113080781e3305ab843ffca0bdc1092885c74f13e5b3786629` |
| `WebCore.framework/Versions/A/WebCore` | `7195af38a69cd6d345871345831e2fcaa0634bc6ffbf3eec61f9b94003aeee88` |
| `JavaScriptCore.framework/Versions/A/JavaScriptCore` | `214f03e07f69df7c487fded9936133f70a60158c5893d3f1c9324ecd954011c5` |
| `protocol.json` | `1277f34c2ce287d2b20fb65adc8127ea65cae7712073aee929f0f7c003314cfd` |

## What the worker exposed

The offline fixture passed presentation, named selection, review, signature, refresh, reissue, cancellation and one-shot checks. On the measurement page, three successive trials each matched the fixture’s expected submission. Memory capacity was identical in all three. Each trial had a separate display worker and a review worker that continued through finish. [Measurement page](../../../wasm/draft-device.ts) · [Memory sampler](../../../wasm/draft-device-memory.ts)

| Wasm linear memory | Initial | After display | After preparing review | After finish |
| --- | ---: | ---: | ---: | ---: |
| Bytes per worker at that boundary | 8,716,288 | 10,092,544 | 10,092,544 | 10,354,688 |

The device cancellation suite also signalled the page at entry to the real finish call, when the worker had 10,092,544 linear bytes. The page invoked termination, discarded the result and completed a fresh retry. Termination provided no view of the retired worker’s memory. [Cancellation test](../../../wasm/test-draft-device.ts)

A separate successful trial scanned for the fixture’s complete contiguous 32-byte seed in the review worker. The observer copied the synthetic marker into JavaScript, wrapped the original exports, and counted matches immediately before and after each call. It sampled again before forwarding each normal worker reply. At every sample it read the current `memory.buffer`, including newly grown pages. The probe added only counts, capacity and a whole-buffer zero test to the normal reply. [Retained-memory test](../../../wasm/test-draft-retained-memory.ts)

| Boundary | Linear bytes | Seed matches | Whole buffer zero |
| --- | ---: | ---: | --- |
| Enter `draft_begin` after argument copy | 9,240,576 | 1 | No |
| Return from `draft_begin` | 10,092,544 | 1 | No |
| Post the review | 10,092,544 | 0 | No |
| Enter `draft_finish` | 10,092,544 | 0 | No |
| Return from `draft_finish` | 10,354,688 | 0 | No |
| Post the signed submission | 10,354,688 | 0 | Yes |

A second run of the retained-memory test in Chromium 159.0.8154.6 produced the same six observations for the same Wasm digest.

Matches are byte patterns. A partial, recoded or derived secret can survive an exact-pattern scan. Capacity includes the reserved Wasm stack, allocator data and linear heap. It gives no live heap allocation count or per-call stack depth. The release link reserves 8,388,608 stack bytes and exports memory but omits the stack pointer. The final zero scan covers the accessible Wasm buffer at that instant. The return payload had already been copied into JavaScript. Native stack frames, spills, vector registers, allocator history outside that buffer and JavaScriptCore-managed copies were outside the observation. [Release link](../../../wasm/build.py) · [Worker copy and retirement paths](../../../wasm/draft-thread.ts) · [Copy ownership](browser-copies.md)

## JIT visibility

The bundled JavaScriptCore shell’s `--options` listed IPInt, BBQ and OMG enabled, plus disassembly switches for BBQ and OMG. The public Playwright WebKit protocol in the pinned bundle exposes no command to report the Wasm compilation tier or read the generated native code for a particular function. As a control, a fresh WebKit browser launched with `JSC_dumpBBQDisassembly=true` and `JSC_dumpOMGDisassembly=true` successfully called a two-argument Wasm integer addition one million times. The Playwright browser diagnostic stream contained launch and exit events only. The control establishes what that capture returned. It cannot establish that either option reached the WebContent process.

[ARITH-14](../../open-work.md#arith-14) tracks the missing desktop WebKit evidence for per-tier arm64 instructions, indirect-call targets, physical spills and CPU-register residue. Establishing them requires a WebContent trace that attributes generated code to Wasm function indices and the execution tier on this engine build. The synthetic runtime results here apply to the listed desktop engine. [Physical phone evidence](phones.md)

## Repeat the run

With the pinned module installed, check its digest and run the existing tests. The page generator embeds the existing binary in the ignored build directory.

```sh
shasum -a 256 build/wasm/draft.wasm
SV_ENGINE=webkit node wasm/test-draft.ts
node wasm/draft-device.ts
SV_ENGINE=webkit node wasm/test-draft-device.ts
SV_ENGINE=webkit node wasm/test-draft-retained-memory.ts --sha256 3d05498954287332cc92fc6fe2861a445393df42ef4521eacbb5d6bdb58ba259
```

For the three capacity samples, open the generated `build/device/draft.html` in an offline Playwright WebKit context, click `#repeat`, wait for `output[data-state=passed]`, and read `linearBytes` and `wasmSha256` from the JSON in `pre`. The retained-memory test runs the same page once and emits six numeric observations. It accepts only the synthetic device page and takes no voter input.
