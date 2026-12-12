# The size check in the linked browser arithmetic

The three fixed-width HACL* entry points in this draft have fourteen indirect call instructions in their combined direct-call graph. All fourteen lie behind one allocation-size failure in the exponentiation kernel. Its compiled callers supply a 16-limb input at that check, independently of the ballot values. Multiplication and modular reduction have no path to it. [Draft routing check](../../../wasm/check-draft-routing.py) · [Call-graph reader](../../../wasm/measure-browser-code.py)

The artifact is `build/wasm/draft.wasm`, SHA-256 `3d05498954287332cc92fc6fe2861a445393df42ef4521eacbb5d6bdb58ba259`. The bound LLD map has payload SHA-256 `f569e410e539531d99222a545d01034fbfb8b42b515ff08070b81f918b8b9edf`. The routing reader checked its function indices and body ranges against the module. All hexadecimal addresses below are Wasm **file offsets**.

| HACL* root | Defined functions reachable by direct calls | Reachable imports | Indirect sites |
| --- | ---: | --- | ---: |
| `Hacl_Bignum4096_32_mod_exp_consttime_precomp` (#9934) | 36 | WASI `proc_exit` | 14 |
| `Hacl_Bignum4096_32_mul` (#9927) | 2 | None | 0 |
| `Hacl_Bignum4096_32_mod_precomp` (#9933) | 4 | None | 0 |

## Which length reaches the guard?

1. In the three graphs, only `exp_consttime_precomp` (#9931) and the recursive squaring routine itself call `Hacl_Bignum_Karatsuba_bn_karatsuba_sqr_uint32` (#9923). All twelve calls from #9931 pass a first argument of 128 limbs. For example, `0x3724e0` loads 128 for the call at `0x3724f7`.
2. At `0x370ec6–0x370ed3`, #9923 selects base squaring when the length is below 32 or odd. Otherwise `0x370ee5–0x370eea` computes half the length by unsigned right shift. Each recursive call (`0x3711f1`, `0x3711ff`, `0x371215`) uses that half. Starting at 128 therefore reaches the base case through 64, 32 and 16. The sole call to `Hacl_Bignum_Multiplication_bn_sqr_u32` (#9924) in these graphs is at `0x370edc` and passes the base-case length unchanged.
3. In #9924, `0x3716bc–0x3716c3` doubles that length. At `0x371922–0x37192b`, the unsigned comparison skips the error block when the result is at most 1,073,741,823. Here it is 32. The fall-through block calls `printf` (#10523) at `0x371948`, then `exit` (#10459) with status 253 at `0x371952`, then executes `unreachable`. Removing just these two direct edges from the graph leaves exponentiation with eight defined functions, zero imports and zero indirect sites.

The build extracts HACL* revision `f557259007db9933442dde10aa995c1b00bd3446` from archive SHA-256 `194ea0fe7e79b2a3f385712f9e47258a4a138a3633358a689ce0a52937efd4f4`. In that tree, `dist/portable-gcc-compatible/Hacl_Bignum4096_32.c:295` supplies 128. The base case and three recursive calls appear in `dist/portable-gcc-compatible/Hacl_Bignum.c:279–307`. The guard is `KRML_CHECK_SIZE(sizeof (uint32_t), aLen + aLen)` at `dist/portable-gcc-compatible/internal/Hacl_Bignum_Base.h:441`. Its definition at `dist/karamel/include/krml/internal/target.h:216–225` prints the size-overflow diagnostic and exits with 253. [Pinned extraction and build](../../../wasm/build.py)

## The fourteen indirect sites

The module initially fills table slots 1 through 4,994. The last column counts initial functions matching the instruction’s type. A matching signature alone does not identify the runtime callee.

| libc helper and function index | Entry path | Indirect call file offsets | Wasm type and site count | Matching initial functions per site |
| --- | --- | --- | --- | ---: |
| `__funcs_on_exit` #10457 | `exit` | `39d8fa` | 16 × 1 | 78 |
| `__stdio_exit` #10505 | `exit` | `3a0820`, `3a0891`, `3a08f5`, `3a0959` | 2 × 4 | 80 |
| `__stdio_exit` #10505 | `exit` | `3a084f`, `3a08be`, `3a0922`, `3a0986` | 28 × 4 | 1 |
| `__fwritex` #10514 | `printf` | `3a0d9b`, `3a0e00` | 2 × 2 | 80 |
| `fwrite` #10515 | `printf` | `3a0e9d`, `3a0f1a` | 2 × 2 | 80 |
| `vfprintf` #10554 | `printf` | `3a26b4` | 2 × 1 | 80 |

Type 16 takes one i32 and returns nothing. Type 2 takes three i32 values and returns i32. Type 28 takes i32, i64 and i32 and returns i64.

## Interruption and remaining evidence

The length argument excludes the diagnostic branch on ordinary execution of these three kernels in this module. A controlled synchronous trap in the test reactor uses `__builtin_trap()`. A pre-wipe trap fires after the kernel has returned. Neither trap redirects control through the HACL* diagnostic. Worker cleanup can inspect its linear memory when JavaScript regains control. A hard stop during a kernel can preempt that cleanup. [Trap probe](../../../wasm/test-hacl-alloc.c) · [Worker retirement checks](../../../wasm/test-hacl-retirement.ts)

Other paths in the ballot worker can reach the same libc functions. This trace does not measure browser dispatch, native register or spill contents, or physical erasure after termination. Target-specific evidence for unobserved engine dispatch remains under [ARITH-14](../../open-work.md#arith-14).
