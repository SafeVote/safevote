# Worker retirement after an interrupted arithmetic operation

On macOS 27.2.1 arm64, Chromium 159.0.8154.6 and WebKit 27.2 cleared all three pages of a disposable reactor's linear memory after a synchronous Wasm trap inside each of three HACL* kernels. The test used public arithmetic inputs. A fresh browser worker ran each case through SafeVote's draft-job handler. [Worker retirement](../../../wasm/draft-thread.ts) · [Browser fixture](../../../wasm/test-hacl-retirement.ts)

| What ran | Power | Product | Reduction | Observation in each browser |
| --- | --- | --- | --- | --- |
| Original HACL* sources, normal return | Pass | Pass | Pass | One synthetic reply byte, 196,608 zero bytes after retirement |
| Original HACL* sources, trap after return and before the ordinary wipe | Pass | Pass | Pass | No reply, 196,608 zero bytes after retirement |
| Instrumented sources, sites disarmed | Pass | Pass | Pass | One synthetic reply byte, 196,608 zero bytes after retirement |
| Instrumented sources, trap inside the selected kernel | Pass | Pass | Pass | Expected site marker, no reply, 196,608 zero bytes after retirement |

The browser checked that arithmetic changed the prefilled scratch area and that its surrounding guards survived. For each interior trap it read the marker from probe-owned memory before the worker's exception handler retired the instance. It then checked every byte of current linear memory, including a page grown after instantiation. Four controls removed the retirement wipe from a disposable worker bundle. Both engines detected the retained pages after a power trap at either point. The baseline also passed all six allocation-failure cases and measured normal stack write depths of 14,848, 2,048 and 5,120 bytes for power, product and reduction. [Runner and omission controls](../../../wasm/test-hacl-alloc.ts)

## Where the traps occurred

The build checks the digest of each complete upstream source file and requires one occurrence of the insertion site within its named function. Each hook is armed for the selected operation only. It records a numeric site identifier and traps before the kernel returns. The original and instrumented probes each build from the same pinned HACL* archive. Only the second disposable link receives the hooks. [Site checks](../../../wasm/test-hacl-interrupt.py) · [Probe selector](../../../wasm/test-hacl-alloc.c)

| Site | Work completed at interruption |
| --- | --- |
| 1 · Power | The first four-bit window of the 256-bit exponent completed its Montgomery multiplication. Further windows and conversion out of Montgomery form remain. [exp_consttime_precomp, line 821](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/dist/portable-gcc-compatible/Hacl_Bignum4096_32.c#L821) |
| 2 · Product | The 128-limb Karatsuba multiplication finished its first recursive half-width subproduct. The next two subproducts and recombination remain. [Karatsuba multiplication, line 78](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/dist/portable-gcc-compatible/Hacl_Bignum.c#L78) |
| 3 · Reduction | The first outer iteration of Montgomery reduction wrote its carry. The remaining 127 iterations and final processing remain. [areduction, line 431](https://github.com/hacl-star/hacl-star/blob/f557259007db9933442dde10aa995c1b00bd3446/dist/portable-gcc-compatible/Hacl_Bignum4096_32.c#L431) |

## Reproduce the measurement

With the pinned WASI SDK, Node and Playwright engines available, run `make wasm-hacl-retirement-test`. Two fresh temporary builds on the same Mac with Node 24.24.0, WASI SDK 33.0+m and LLVM 22.1.0 yielded the following SHA-256 digests. The diagnostic extends the source at `dc2cb33c`. Chromium used Playwright revision 1255 and WebKit used revision 2388. [Build recipe](../../../wasm/build.py)

| Disposable module | SHA-256 |
| --- | --- |
| Baseline | `1ecf4d351121c86139199548b4bde53042fdaf738ecfebfb7263358acff08bb1` |
| With interior interruption sites | `933f1cb3e91c59dbee4433813691b43e6609e485f763b619f74f233330f76537` |

The result depends on JavaScript regaining control to run the worker's cleanup handler. Hard termination, other interruption sites, native registers and spills, engine-owned memory and mobile devices require their own evidence. The test adapts a small synthetic reactor to the draft worker's interface. Full-ballot execution and the shipped module's compiler layout have separate checks.
