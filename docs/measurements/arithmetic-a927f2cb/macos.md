# Native private arithmetic on macOS arm64

On December 11, 2026, the private HACL* desktop library completed the signed synthetic ballot fixture. After interrupting a limb multiplication inside each of power, product and reduction, resuming the process reached the real stack clear in all three cases. LLDB read all 16,384 bytes of the live clearing array as zero. Killing an otherwise identical process at the same instruction prevented that operation's return and clear. Qualifying register contents and runtime-owned copies for real voter keys remains open under [SHARED-06](../../open-work.md#shared-06).

## Target and inputs

The source was [a927f2cb](https://github.com/SafeVote/safevote/commit/a927f2cb14fefdf54fa279913f98449bc8452c48fbcca49f9ccda9bdda4cc26c). Checkout `dc2cb33c198234875ae5c3c578f2b4685fd62e11378ee17488f6376ba75c54d0` adds the investigation plan to three Markdown files. The test host was an Apple M5 Max, macOS 27.2.1 build 26B131, Darwin 27.2.0 arm64. The private-only 64-bit build used macOS SDK 27.2, Lean 4.36.0 (`611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9`) and the Lean toolchain's Clang 23.1.1 (`6dfe1677ab8dffbc6ec13d53a1e0215d75147689`). Inspection used Apple LLVM 21.0.0 and LLDB 2103.0.34.407. The fixture ran with Swift 6.4.2, Node 24.24.0, Kotlin 2.5.0 and OpenJDK 27.0.1.1.

| Input or output | SHA-256 |
| --- | --- |
| Pinned HACL* source archive, `f557259007db9933442dde10aa995c1b00bd3446` | `194ea0fe7e79b2a3f385712f9e47258a4a138a3633358a689ce0a52937efd4f4` |
| `build/native-hacl/libsafevote.dylib` | `578b25a89eb3dfde6b48066ff7548689c7146e17e788ad07d732fa56bae6da36` |
| Paired `libleanshared.dylib` | `9fa4e429820684b59ff37740ca77744a2cd6de70e6e963ef0904760c6921aed5` |
| Swift signed-fixture executable used by LLDB | `1ea21385fb1b216589ce761b8c07a1cd5e0149bb93576e73928529ee9bcd09b5` |
| Framed fixture stream from `tests/clients/draft-packet.ts`, 1,385,855 bytes | `0eb67d429c089746e72dda7c75dda2d9f5ca81fa5d216d5cb94b235faef11d4d` |

## Calls and ownership

The [desktop routing check](../../../scripts/check-desktop-draft-routing.py) passed against the library hash above. The linked draw and proof sites call the private scalar adapters. The Python fixture confirmed the loaded providers for the bridge, ordinary Lean power and GMP in the paired library and runtime. In a separate instrumented native build, the authenticated draft used 36 scalar powers and 180 products, matched the portable build's 77-byte result and passed all twelve expected private caller traces.

| Operation | Direct call sites in this Mach-O image |
| --- | --- |
| Power | `power_words` calls `Hacl_Bignum4096_mod_exp_consttime_precomp` at `0x3333a4` and the stack clear at `0x3333a8`. It clears the four exponent words on return. |
| Product | The combined adapter calls `power_words` twice at `0x33382c` and `0x333840`, then `Hacl_Bignum4096_mul` at `0x333854` and the stack clear at `0x333858`. It clears both 512-byte factors. |
| Reduction | The same adapter calls `Hacl_Bignum4096_mod_precomp` at `0x333a6c` and the stack clear at `0x333a70`. It clears the 1,024-byte product. Result conversion precedes the final base and result wipes. |

Following immediate `b` and `bl` targets from the three HACL* entries yielded 16 distinct in-image function entries. The disassembly contained 418 store instructions addressed from `sp` or `x29` in those functions. This includes ordinary local writes and saves. None of those functions contained a register-indirect call or branch. Their only external branch targets resolved to the system stubs for `bzero`, `memcpy` and stack-check failure. This scopes the absence of allocation calls to the HACL* computation after precomputation.

Tracing from both scalar adapters and the one-time `setup` function yielded 28 in-image functions. Imported operations include Lean natural-number shifts, additions, conversions and reference release. The adapter constructs the returned Lean natural number one word at a time. Intermediate and shared Lean values can survive outside the HACL* wipe. The native adapter passes the fixed `setup` callback to `pthread_once` and registers `finish` with `atexit` to release the heap-allocated public-modulus context. The system loader resolves imported calls. The exact system implementations, runtime allocations and final heap contents were outside the observed ranges.

The [serial edge probe](../../../wasm/test-native-hacl.py) matched 43 powers and 8 products against Lean. Eight concurrent threads also matched at startup. The normal-return observer reported 70,496 cleared adapter bytes and 75 stack clears. All three controls failed as expected when the double-width wipe, covered range or scratch clear was shortened. Nine malformed input shapes trapped.

The [native bridge release test](../../../tests/test_native_clear.py) passed against this private library. It inspected exclusive input copies, shared-array preservation, control handles and separately allocated replies. The [Swift and JNI probes](../../../scripts/check-draft-clients.sh) passed against the same pair, including allocation failures and controls that shorten a wipe and require exit 87. Swift kept the review readable after releasing the handle. JNI checked its input copies immediately before free. The caller still owns its original inputs. Python's five simulated cleanup tests passed separately. These probes observe designated live buffers at release, without reading freed storage.

## Interruptions inside the linked arithmetic

The signed Swift client started a fresh process per operation and outcome. A one-shot breakpoint first selected the intended outer operation. A second stop reached a multiply instruction in its nested arithmetic. All addresses below are unslid Mach-O file addresses. The stack extent is the measured distance from that instruction's live stack pointer to the stack pointer of its calling adapter (`power_words` or `Scalar256_powerProduct`). The two Karatsuba stops had three nested mul frames. These samples establish depths for this input and instruction only.

| Outer operation | Inner instruction | Sampled kernel stack | Bytes inside the later zeroed array |
| --- | --- | ---: | ---: |
| `exp_consttime_precomp` | Karatsuba `mul x1, x1, x14` at `0x31a200` | 15,120 | 15,080 |
| `Hacl_Bignum4096_mul` | Karatsuba multiply at `0x31a200` | 2,640 | 2,600 |
| `Hacl_Bignum4096_mod_precomp` | `reduction` unsigned multiply-high at `0x331818` | 5,312 | 5,272 |

The live sampled stack contained nonzero bytes at each math stop. On resumption, the next call to `clear_hacl_stack` passed `sp+8` and `0x4000` to the `bzero` stub at `0x334640`. At the return address `0x333b20` LLDB checked the live scratch interval before the frame was released. All three processes completed the signed fixture with status 0. The upper 40 bytes of each sampled interval lay outside the array. The clear routine writes its 8-byte stack canary and saves register pairs `x20/x19` and `x29/x30` there. Those 40 bytes hold live frame state during the clear. No scalar value or register payload was retained in the report.

In each termination trial, LLDB killed the process at the same multiply instruction. All exited with signal 9 before the stack wipe, reply or caller release. No process memory was examined after termination. A resumable debugger stop exercises continuation into the ordinary return path. It does not establish recovery after a fatal arithmetic exception. Current registers at the stop, spill slots outside the observed interval, caller registers saved and restored by the ABI, heap copies, crash reporting, image snapshots and OS reclamation remain outside the erasure claim. The investigation leaves runtime, register and operating-system remanence and timing as blockers for [independent private-arithmetic qualification](../../open-work.md#shared-06).

## Repeat the checks

From the checkout root, use the pinned Node and Lean toolchains. The private archive must be available to the build.

```sh
make native-private-hacl
python3 -IB scripts/check-desktop-draft-routing.py build/native-hacl/libsafevote.dylib
python3 -B wasm/test-native-hacl.py --draft-only --bits 64
./scripts/check-draft-clients.sh --private-hacl python swift-cleanup kotlin-cleanup
python3 -IB -c 'from pathlib import Path; import runpy; runpy.run_path("tests/test_native_clear.py")["run"](Path("build/native-hacl").resolve())'
python3 -B clients/python/test_draft_cleanup.py
```

For the interruption trials, compile the `swift` arm of the client script with `swiftc -O`, link the candidate via its absolute rpath and redirect the framed fixture to stdin for LLDB's `process launch -i`. Set one-shot breakpoints with `--shlib libsafevote.dylib`. After reaching the outer symbol, use `--name Hacl_Bignum_Karatsuba_bn_karatsuba_mul_uint64 --address-slide 0x34c` for power or product, or `--name reduction --address-slide 0x58` for reduction. Kill that process at the stop. On a fresh run continue to `--name clear_hacl_stack --address-slide 0x34`; compare its live 16,384 bytes beginning at `sp+8` with zero and continue the fixture to exit. Record lengths, verdicts and stack-pointer differences only.
