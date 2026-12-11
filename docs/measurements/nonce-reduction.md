# Integer nonce reduction after compilation

This inspection records the earlier `ed4b109` implementation. It motivated the [fixed-width integer scalar](../assurance.md#fixed-width-integer-scalars) used by the current draft. The locations below refer to the earlier binary.

The [32-byte reducer](../../SafeVote/Profile/Reduce256.lean) adds 189 from
the low end of the SHA-256 digest. A carry means the digest reached
`q = 2^256 − 189`. It selects the low 32 bytes of the sum on carry and the
original bytes otherwise. [Lean proves](../../SafeVote/Format2/Nonce.lean)
that the scalar and zero policy agree with the original modulo calculation.
**Decoding the reduced bytes still branches on the value.**

## Inspection on 11 December 2026

Commit `ed4b109` used the shared `wasi-sysroot-33.0+m` target libraries.
The inspection used macOS 27.2.1 arm64, Lean 4.36.0 and Homebrew LLVM
23.1.4. Run these commands from the repository root against the existing
[draft build](../../wasm/build.py) and Lake objects.
Addresses below are specific to this sample. Check hashes before using them.

```sh
D=/opt/homebrew/opt/llvm/bin/llvm-objdump
W=build/wasm/draft.wasm
I=.lake/build/ir/SafeVote
shasum -a 256 "$W" "$I/Profile/Reduce256.c.o.export"
nm .lake/build/bin/safevote | grep -E 'Profile_Reduce(256|Byte)|Format2_Nonce_derive$'
for f in Format2/Nonce Profile/ReduceByte Profile/Reduce256 Profile/Crypto; do
  "$D" -dr --no-show-raw-insn "$I/$f.c.o.export"
done
"$D" -d --no-show-raw-insn "$W" | awk '
  /^[0-9a-f]+ </ && !/<CODE>:/ { i++ }
  i+11 == 1399 || (i+11 >= 1734 && i+11 <= 1735) || (i+11 >= 1852 && i+11 <= 1855)'
```

| Artifact | SHA-256 |
| --- | --- |
| `draft.wasm` | `754a33f78fec80f153d96d836879c6ef2e1e562b4449f181226610b3c2661486` |
| `Reduce256.c.o.export` | `67faa8c34a797f61f2953fd22bd527a0c0b791bce5a71a0239d65be224e401d4` |

**Draft Wasm (`-O2`).** The installed module strips names. The command
numbers bodies after 12 imported functions. Matching the generated C call
sequence and constants identifies the integer branch at `0xef138` in
function 1399. It calls 300, 1855 and 1735 in sequence, then returns.
The 32-byte gate in 1855 leads through 1854 to recursive 1852. The initial
carry is tagged 379 (`2 × 189 + 1`), packed in the upper half of the
`i64.const` at `0x11f6b8`. The byte step uses `i32.add`, masks the low
byte and shifts the sum by seven before setting the tag bit. The selector
in 1853 (table slot 767) combines two masks at `0x11fa0d`–`0x11fa1c`
using addition of −1, `i32.sub`, `i32.and` and `i32.or`. No branch chooses
between the two byte values.

**Native arm64 (`-O3`).** The CLI symbol check finds only the two reducer
initializers. The native evidence here is the compiled object code.
The integer branch of `Nonce_derive` calls SHA-256, the reducer and
`Profile_num`. The reducer inlines the [byte operations](../../SafeVote/Profile/ReduceByte.lean).
At `0x160` it adds, then extracts eight bits with `bfi`. The tagged carry
uses `lsr` and `orr`. The selection at `0x2e0` uses `neg`, `sub`, two
`and` instructions and `orr`. P-384 retains its original remainder operation.

## Findings in the earlier build

Both outputs include list management, allocation and reference-count checks.
The [big-endian conversion](../../SafeVote/Profile/Crypto.lean) folds
`n × 256 + byte`. Wasm 1735 calls 1734, where branches at `0x118a5e` and
`0x118a71` test the accumulator. The native fold in `Crypto` tests for
zero at `0x160` and can call `lean_nat_overflow_mul` and `lean_nat_big_mul`.
A fixed byte count does not establish constant time. Follow the scalar
through decoding, proof construction and exponentiation, inspect the
browser's generated machine code, and measure on target devices. This
inspection measured no timings.
