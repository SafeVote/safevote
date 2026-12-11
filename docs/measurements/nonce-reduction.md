# From nonce bytes to the encrypted ballot

In the installed HACL* draft, the two factors of the second ciphertext
component stay in fixed-width buffers until their product has been reduced
modulo `p`. Only the resulting component returns to Lean as a natural number.
This matters because one factor, `g^mark`, depends directly on the choice.

## Inspection on 11 December 2026

The sample includes the fused `powerProduct` change on top of `81d8d04`.
It used Lean 4.36.0, the shared `wasi-sysroot-33.0+m` target libraries and
the [draft builder](../../wasm/build.py) with `-O2`. The installed
`build/wasm/draft.wasm` was 3,949,772 bytes with SHA-256
`f8ab95496682ed31a047cb61ebe0d468eba76ec91533d538bc009b6323697da0`.

The builder checks the link map for both private power wrappers and rejects
the corresponding unwrapped Lean symbols in the installed draft. The
temporary link map identified the calls in the stripped module. These function
numbers and hexadecimal byte offsets apply only to this sample.

| Step | Observation in the installed Wasm |
| --- | --- |
| [Integer nonce](../../SafeVote/Format2/Nonce.lean) | Function 1405 calls SHA-256 and the 32-byte reducer (1862) at `0xef7e8` and `0xef7ee`, then returns the bytes. The selector in 1860 combines masks with `i32.and` and `i32.or`. |
| [Ciphertext](../../SafeVote/Format2/ContestProof.lean) | Function 1022 calls 9757 for `g^nonce` at `0x83a4e`. The public contest bound selects the [mark encoder](../../SafeVote/Profile/ScalarMark.lean). The call at `0x83ae6` passes the key, nonce, generator and encoded mark to 9758. |
| [Two powers](../../wasm/benchmark-hacl.c) | In 9758, calls at `0x35312b` and `0x353141` invoke `power_words` (9755). It reads eight four-byte groups at offsets 16 through 44 in the Lean byte array object, reverses byte and word order, and passes an explicit 256 bits to `Hacl_Bignum4096_32_mod_exp_consttime_precomp` (9772). |
| Product and reduction | The call at `0x353159` multiplies two 128-word results into 256 words (9765). At `0x353254`, `mod_precomp` (9771) reduces that full product. The only `take_result` call in 9758 is at `0x3532d4` (9756). |

## Repeat the inspection

Run from the repository root with the existing generated C and draft.
These commands used Homebrew LLVM 23.1.4 on macOS 27.2.1 arm64. The awk
counter accounts for 12 imported functions before the first defined body.

```sh
D=/opt/homebrew/opt/llvm/bin/llvm-objdump
W=build/wasm/draft.wasm
I=.lake/build/ir/SafeVote
shasum -a 256 "$W"
sed -n '/^LEAN_EXPORT .*Nonce_derive(uint8_t v_/,/^}/p' "$I/Format2/Nonce.c"
grep -E ' = .*_(powerProduct|power|markScalar|ofMark___redArg)\(' "$I/Format2/ContestProof.c"
grep -E ' = .*_(num|power|mul)\(' "$I/Profile/ScalarPower.c"
"$D" -d --no-show-raw-insn "$W" | awk '
  /^[0-9a-f]+ </ && !/<CODE>:/ { n = ++i + 11 }
  n == 1022 || n == 1405 || (n >= 1859 && n <= 1862) || n == 1879 ||
  (n >= 9753 && n <= 9758) || n == 9765 || n == 9771 || n == 9772'
```

## Scope and remaining work

The earlier `ed4b109` draft decoded the reduced nonce immediately.
The accumulator in `Profile.num` branched on zero and magnitude. The
[current scalar path](../assurance.md#fixed-width-integer-scalars) avoids
that conversion for these browser power inputs. The generated
[portable Lean definition](../../SafeVote/Profile/ScalarPower.lean) still
decodes both exponents and multiplies natural numbers. Native and portable
builds use that definition.

[Lean's product model](../../SafeVote/Profile/ScalarProduct.lean) proves
that the full product fits and reconstructs the right residue under the
power, multiplication and reduction contracts. The proof does not verify
the C bindings, generated code or buffer erasure. Mark-dependent list
splitting and proof construction remain, as do allocation and conversion
of the final residue. Inspect the browser's generated machine code and
measure on target devices before making any timing claim. This inspection
measured no timings.
