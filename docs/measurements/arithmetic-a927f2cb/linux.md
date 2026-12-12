# Linux x86-64 private arithmetic

Ubuntu 24.04 and 26.04 produced identical private HACL* libraries for the pinned voting code. The Linux checks exercised a signed Python session, Swift and JNI caller cleanup, and the routing of private arithmetic. The linked library calls the 16 KiB scratch clear immediately after each power, multiplication and reduction. Erasure after interruption inside those operations is still a release blocker. [Native build and test run](https://github.com/SafeVote/safevote/actions/runs/48917578890) · [ARITH-15](../../open-work.md#arith-15)

## Builds and hashes

The native job built `dc2cb33c`. Only three planning documents differ from `a927f2cb`. Its two Ubuntu runners used the Lean 4.36.0 toolchain and Clang 23.1.1 targeting `x86_64-unknown-linux-gnu`. Both retained the default and private ELF files. GitHub’s comparison job passed. Downloading both artifact sets and comparing the corresponding files locally with `cmp` reproduced the match. The runner logs identify the architecture and OS image. The physical CPU model remains unknown. [Revision comparison](https://github.com/SafeVote/safevote/compare/a927f2cb...dc2cb33c) · [Ubuntu 24.04](https://github.com/SafeVote/safevote/actions/runs/48917578890/job/150448335309) · [Ubuntu 26.04](https://github.com/SafeVote/safevote/actions/runs/48917578890/job/150448334921)

| File | SHA-256 |
| --- | --- |
| Private HACL* client library, retained as `private-hacl.so` | `40e1dd9c87ac4d2f92d35b082904d8794061adc188973e0cb32dcfbd741afa1a` |
| Default `libsafevote.so` | `3e9f5e0ee602f3dba3be3c4a702823114c53f3f165f9f97ae622264a479f0f18` |
| `libleanshared.so` used by the private library | `e2c403b411497bbc325d0a26bf57ba0132271750bf6d84e32cd61a9db4777252` |

The pinned public CI also identified the ordinary verifier executable as SHA-256 `9614a7a5ec885c664187369098118a651f4be226cd1428859f594c119be75931`. It traced public commitment and membership checks through `lean_nat_powmod` and `lean::mpz::powm` to GMP. Its shared runtime hash matched the private pair above. [Pinned public CI job](https://github.com/SafeVote/safevote/actions/runs/48916241571/job/150443932433)

## Private operations in the linked ELF

LLVM objdump 23.1.4 disassembled the hashed private ELF. The addresses are ELF virtual addresses. For each HACL* routine, following local direct calls and branches yields the count of distinct local functions below, including the routine itself. All observed register- or memory-indirect transfers in these arithmetic closures cross the named dynamic import stubs. Counting statically reachable branches includes paths a particular input may never take.

| Operation | Normal return | Reachable HACL* routine and helpers |
| --- | --- | --- |
| Power | `power_words` loads the four exponent words through `%rax` into 32 stack bytes. At `0x45d63e` it calls `Hacl_Bignum4096_mod_exp_consttime_precomp` with a 256-bit exponent. At `0x45d643` it calls the scratch clear, then explicitly stores zero into all four exponent slots. | 12 local functions. Dynamic imports are `memcpy` and `memset`. The inner exponentiation routine reserves `0x3838` stack bytes before deeper calls. |
| Product | The scalar product saves six registers, reserves `0xc08` bytes and calls `power_words` twice. It calls `Hacl_Bignum4096_mul` at `0x45d9a2`, then the scratch clear at `0x45d9a7`. | 6 local functions. The multiply reserves `0x808` stack bytes. Its only dynamic import is `memset`. |
| Reduction | The scalar product calls `Hacl_Bignum4096_mod_precomp` at `0x45da88`, then the scratch clear at `0x45da8d`. It passes the result to `take_result` at `0x45db1c`. | 9 local functions. The reduction entry reserves `0x1218` stack bytes. Dynamic imports are `memcpy` and `memset`. |

All three clear calls reach `0x45db60`. This routine saves `%rbx`, reserves a fresh 16,384-byte stack region, passes its address, zero and its size to `memset@plt`, releases the region and restores `%rbx`. Coverage of an earlier frame depends on its actual depth and position. The scalar wrappers also call `pthread_once` for setup and import Lean operations for natural comparison, shifts, addition, conversions and reference release. Result conversion and the caller’s exponent byte array therefore require a separate ownership trace. [Adapter source](../../../wasm/benchmark-hacl.c) · [Native scratch clear](../../../wasm/hacl-scratch.h) · [ELF routing check](../../../scripts/check-linux-draft-routing.py)

## Caller cleanup and remaining evidence

The signed Python test loads a relocated private library and its expected sibling runtime. On both distributions, Swift 6.4.3 and Kotlin 2.4.21 on Temurin 21.0.13.1 passed the cleanup probes. The Swift probe observes bridge handles and replies immediately before free, including a retained review. The JNI probe observes native copies of Kotlin inputs immediately before free. Both drivers require exit status 87 when a deliberately shortened clear leaves bytes behind. The jobs recheck the hashes of the selected library pairs around the probes. These controls establish cleanup for the observed allocations. The signed draft still crosses managed memory in Lean, Swift or the JVM. [Python selection test](../../../tests/test_native_selection.py) · [Swift observer](../../../tests/clients/swift-cleanup.c) · [JNI observer](../../../tests/clients/jni-cleanup.c) · [Shortened-clear controls](../../../scripts/check-draft-clients.sh)

[ARITH-15](../../open-work.md#arith-15) tracks the remaining Linux measurements. Record the CPU model and resolved libc routines, stack high-water marks, allocation owners, register and stack copies after normal return, and the same observations for an interruption inside each of the three operations. Record the last observed lifetime of each surviving copy, including callers and result conversion, and whether control returned to the host or the process terminated. The two distributions’ reproducible ELF and caller cleanup results provide the baseline for those trials. [Investigation checklist](../../work-evidence.md#arith-02-finish-checklist)
