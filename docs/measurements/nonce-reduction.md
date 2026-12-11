# From nonce bytes to the encrypted ballot

The installed HACL* draft visits every possible mark twice when assembling
an integer range proof. It uses the same pair of power products for every
branch, including the voter's choice. The choice controls a byte mask.
This is evidence about the compiled call schedule. Timing on a device
remains an open question.

## Checking the linked draft

The [build check](../../wasm/check-draft-routing.py) matches 10,423 function
bodies to their ranges in the stripped draft’s link map and checks direct
calls in 41 of them. Two local links on 11 December 2026 produced the same
3,954,705 bytes, SHA-256
`fa4381c6f9c87e82f03a19f73da6cab85c3d0b32bc63343cbd19737052644da5`.

On this build `proveFixed` (1455) calls the first scan (1570), emits the
commitments (1452) and calls the same scan again. Each branch encoder
(1451) calls the fused product (9778) twice. Its two `power_words` calls
(9774) each clear the HACL* scratch frame after exponentiation. The product
also calls the same [stack clear](../../wasm/hacl-scratch.h) (9776) after
multiplication and after reduction.

The previous draft at `c72b5ac` had SHA-256
`c815a9cc158f66c841f9301b71f513eaa4fa7ff9e74777230151e1ba71e90cdf`.
We compared the routing checker's decoded instructions for its 38 checked
bodies with their counterparts above. With call indices resolved to names
and the three new clear sites removed, all 38 instruction lists matched.
The new helper added one body. Two more bodies are now checked in
the same binary. The check ends at the Lean runtime and C library
boundaries. [Rebuild with the map](../../wasm/README.md#build)
to repeat the routing check.

In that binary, `selectEq` (1903) compares its two indices with `i64.eq`
and passes the result and both candidate scalars to `selected` (1886).
The latter captures the bit in a closure for `List.zipWith`. The check
resolves its initial table slot 769 to function 1885 and matches the
straight-line byte mask there. In four separate copies we changed the
table entry, the slot stored in the closure, a mask subtraction or one
comparison operand. Node accepted all four as valid Wasm. The routing
check rejected each against the original symbol layout. This checks the
initial binding and instructions, leaving dynamic dispatch and timing open.

Earlier controls retained both wrappers but redirected one ciphertext
power to ordinary arithmetic or replaced a direct call in the word
conversion helper with an indirect one. Both copies were valid Wasm.
The routing check rejected both.

The [Lean scalar proof](../assurance.md#fixed-width-integer-scalars) covers
every 256-bit multiplier below the group order. A separate [compiled
probe](../../wasm/README.md#test-the-hacl-power-operation) observed the
expected 256 rounds on each of 260 synthetic inputs. Its interposed
calls run only in the disposable test link.

## Earlier inspection on 11 December 2026

The sample includes [proof assembly](../../SafeVote/Format2/ProofAssembly.lean)
and the simplified [mark encoding](../../SafeVote/Format2/ContestProof.lean)
on top of `7b4012b`. It used Lean 4.36.0, `wasi-sysroot-33.0+m` and
the [draft builder](../../wasm/build.py) with `-O2`. The installed
`build/wasm/draft.wasm` was 3,951,822 bytes with SHA-256
`5f27a4395f302e8cd77ea11dea013fb5bd92e2f0e5aa16b635452843b7b171ef`.

The builder checks the temporary link map for the two private power wrappers
and the absence of the corresponding unwrapped Lean symbols. Matching the
map to the stripped Wasm gave the following function numbers for this sample.

| Step | Compiled evidence |
| --- | --- |
| [Candidate draws](../../SafeVote/Format2/ContestRandomness.lean) | The draw calls `publicPairs` (1561) for indices 0 through the public bound. The callback (1037) calls `Nonce.derive` (1403) twice, for the challenge and response candidates. Its integer path returns the [reduced digest](../../SafeVote/Profile/Reduce256.lean) as bytes. |
| [Ciphertext](../../SafeVote/Format2/ContestProof.lean) | Function 1022 calls 9767 for `g^nonce`, 1890 to [encode the mark](../../SafeVote/Profile/ScalarMark.lean), then 9768 for `key^nonce × g^mark mod p`. No alternative encoder appears in this function. |
| [Two complete scans](../../SafeVote/Format2/SimulationScan.lean) | `proveFixed` (1448) calls 1563 twice on the original candidates. First it substitutes `(0, witness)` at the chosen index. After computing the challenge and response it substitutes the final pair. Only then does the response map call `reveal` (1443) to decode both scalars. |
| [Selection](../../SafeVote/Profile/ScalarSelect.lean) | Each scan loop (1562) calls 1559, which calls 1896 twice. The compiler turned the source equality expression into `i64.eq` followed by a call to 1879 with both inputs. There is no branch on the comparison in 1896. The byte selector (table slot 769, function 1878) combines masks using subtraction, AND and OR. |
| Commitments | The loop in `emit` (1445) lowers the public ciphertext component with `Profile.mul` (1759) and calls `encodeBranch` (1444) for each pair. The latter calls 9768 twice. There is no separate commitment path at the chosen index. |

The [fused product](../../wasm/benchmark-hacl.c) in 9768 calls `power_words`
(9765) twice. Each invocation reads eight four-byte groups from the exponent,
reverses byte and word order and specifies 256 bits to HACL* (9782).
Multiplication (9775) produces 256 words from two 128-word residues.
Reduction (9781) precedes the only call to `take_result` (9766). Neither
individual factor, including `g^mark`, is converted to a Lean natural number.

## Repeat the inspection

Run from the repository root with generated C and the draft with stack clearing.
These commands used Homebrew LLVM 23.1.4 on macOS 27.2.1 arm64. They
locate the two scans and their shared commitment loop by direct calls,
without fixed addresses. The search uses this compiler's equality pattern
and the product wrapper's 3,072-byte frame and scratch clears. If a pattern
changes or becomes ambiguous, check the next build's link map before
drawing conclusions.

```sh
D=/opt/homebrew/opt/llvm/bin/llvm-objdump
W=build/wasm/draft.wasm
I=.lake/build/ir/SafeVote
shasum -a 256 "$W"
sed -n '/^LEAN_EXPORT .*Nonce_derive(uint8_t v_/,/^}/p' "$I/Format2/Nonce.c"
grep -E ' = .*_(publicPairs___redArg|derive|scan|selectPair|selectEq|emit|encodeBranch|powerProduct|ofMark___redArg|reveal)\(' \
  "$I/Format2/ContestRandomness.c" "$I/Format2/SimulationScan.c" \
  "$I/Format2/ProofAssembly.c" "$I/Format2/ContestProof.c"
grep -E ' = .*_(num|power|mul)\(' "$I/Profile/ScalarPower.c"
N=$(node -e 'const m = new WebAssembly.Module(require("fs").readFileSync(process.argv[1]))
  console.log(WebAssembly.Module.imports(m).filter(x => x.kind === "function").length)' "$W")
python3 - "$D" "$W" "$N" <<'PY'
import re, subprocess, sys
_, tool, wasm, imports = sys.argv
text = subprocess.check_output([tool, "-d", "--no-show-raw-insn", wasm], text=True)
bodies = re.split(r"(?m)^(?=[0-9a-f]+ <)", text)[2:]  # Skip file header and CODE label.
body = dict(enumerate(bodies, int(imports)))
calls = {i: list(map(int, re.findall(r"\bcall\s+(\d+)", s))) for i, s in body.items()}
def callers(target, count=1):
    return [i for i, c in calls.items() if c.count(target) == count]
eq, = [i for i, s in body.items() if re.search(r"i64\.eq\s", s)
       and len(calls[i]) == 1 and "br_if" not in s]
pair, = callers(eq, 2)
loop, = callers(pair)
scan, = callers(loop)
prove, = callers(scan, 2)
product, = [i for i, s in body.items() if re.search(r"i32\.const\s+3072\b", s)
            and callers(i, 2) and len(calls[i]) >= 7 and calls[i][-7] == calls[i][-6]
            and calls[i][-4] == calls[i][-2]]
power, _, multiply, clear, reduce, _, result = calls[product][-7:]
assert calls[power][-1] == clear and "memory.fill" in body[clear]
encode, = callers(product, 2)
emit, = callers(encode)
assert callers(emit) == [prove]
assert [f for f in calls[prove] if f in (scan, emit)] == [scan, emit, scan]
for i in [prove, scan, loop, pair, eq, *calls[eq], emit, encode, product, power, clear]:
    print(i, body[i].split()[0], calls[i])
print(body[eq], body[power], body[clear])
PY
```

## Reusing a ciphertext

At `4ec7a73` the preparer encrypted each selection once for the ballot and
again for its proof. The [preparer](../../SafeVote/Format2/ContestProof.lean)
now passes the same ciphertext to both steps. This saves one `g^nonce`
and one fused product of two powers per column. The aggregate proof still
uses a separate ciphertext derived from the summed nonce and marks.

For the [city fixture](../../tests/ContestProof.lean), three columns have
three branches each and the limit proof has four. In a temporary native
`-O2` build, we counted entries to the generated `Scalar256.power` function
while sealing one contest with marks `[0, 1, 2]`. The count fell from 73
to 64. Both encodings had SHA-256
`85a04cd02f812f06ea87084a578f8f80cebafeb3e370881711a6165744208d65`.
The count excludes public preflight and verification powers.

To repeat the count, run the [development probe](../../scripts/contest-powers/measure.sh)
from the repository root.

```sh
make test-archives
sh scripts/contest-powers/measure.sh
```

The script compiles a temporary instrumented copy of the generated scalar
power module. The four synthetic totals 0 through 3 each took 64 calls.
Four encryptions cost three powers each. The 13 proof branches add four
powers each. The probe checks every encoded contest with the public verifier
outside the counter. No instrumentation enters the shipped library.

## Scope and remaining work

The earlier `ed4b109` draft decoded the reduced nonce immediately.
The accumulator in `Profile.num` branched on zero and magnitude. The
[current scalar path](../assurance.md#fixed-width-integer-scalars) avoids
that conversion for browser power inputs. The generated
[portable Lean definition](../../SafeVote/Profile/ScalarPower.lean) still
decodes both exponents and multiplies natural numbers. Native and portable
builds use that definition.

`proveFixed_eq_reference` establishes the same ordered Lean responses as
the reference prover. [Lean's product model](../../SafeVote/Profile/ScalarProduct.lean)
assumes the power, multiplication and reduction contracts. These results
do not verify the C bindings, compiler, memory erasure or browser machine
code. Input checks, mark conversion, list allocation, group arithmetic and
conversion of the returned residues still require review. Direct call sites
alone cannot establish execution counts or constant time. This inspection
measured no timings.
