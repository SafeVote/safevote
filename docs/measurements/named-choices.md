# How the draft scans named choices

On an accepted contest with **C** canonical options and **S** selected
names, two scans each consider **C × S** pairs of names. A match does
not end either inner loop. The work inside a single comparison still
depends on the names.

## Inspection on 11 December 2026

This inspection used the generated C for [DraftChoices.lean](../../SafeVote/Format2/DraftChoices.lean)
at `a743da5` and the installed HACL* draft, 3,952,577 bytes, SHA-256
`6473402e94588dce6754eecbc64764b3d9474192a8e0710429fbcb28abb0fbfb`.
Function indices and hexadecimal instruction offsets below identify this
stripped Wasm file only.

The generated C specializes `List.foldl` for `matchBit`. It calls
`lean_string_dec_eq`, converts the result to a byte, ORs it into the
accumulator and continues with the tail. Only the empty list returns the
accumulator. The two callers use opposite argument orders. Lean 4.36.0's
[string equality helper](https://github.com/leanprover/lean4/blob/611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9/src/include/lean/lean.h#L1551-L1558)
first compares pointers, then sizes. For distinct pointers with equal
sizes the [runtime](https://github.com/leanprover/lean4/blob/611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9/src/runtime/object.cpp#L2188-L2190)
uses `memcmp`.

| Step | Evidence in the installed draft |
| --- | --- |
| Check that each selected name is known | `align` (1252) stores table index 497 in a closure at `d6e09`–`d6e0f` and calls the all-elements check (3377) at `d6e61`. That slot points to 1250. Its loop at `d64ab` scans the canonical names for one selected name. Only after the loop does it test the accumulated byte against one. |
| Construct marks in canonical order | On success, 1252 recursively aligns the remaining contests at `d6f27` before calling 1248 at `d7052`. The outer loop at `d621d` visits canonical options. Each inner loop at `d631e` starts with zero and scans the selected names. The result becomes a mark. |
| Compare one pair | In 1248, identical pointers contribute one at `d6360`. Different byte lengths contribute zero at `d6379`. Otherwise the loop calls 180 at `d6385` and ORs the result at `d638b`. All three paths branch back to the loop. Function 1250 has the same three paths at `d64ed`, `d6506` and `d6518`. |
| Compare equal-length strings at distinct addresses | Function 180 calls 10383 at `26c89` and tests its result for zero. In 10383 two byte loads, `i32.ne` and `br_if` at `385ea9` exit on the first mismatch. Equal bytes continue until the length runs out. |

## Repeat the inspection

Run from a checkout with generated C and the matching installed draft.
These commands use Node, Python 3 and Homebrew LLVM 23.1.4. They check the
artifact hash, read the single active function table segment and show
the two loops and their callers. The function numbering includes the
module's 12 imported functions. Recheck the mapping for any new binary.

```sh
C=.lake/build/ir/SafeVote/Format2/DraftChoices.c
sed -n '75,95p;108,117p;128,188p;216,225p;406,465p' "$C"
D=/opt/homebrew/opt/llvm/bin/llvm-objdump
W=build/wasm/draft.wasm
"$D" -s -j ELEM "$W" | head -5
node -e 'const m = new WebAssembly.Module(require("fs").readFileSync(process.argv[1]))
  require("assert").strictEqual(WebAssembly.Module.imports(m).filter(x => x.kind === "function").length, 12)' "$W"
python3 - "$D" "$W" <<'PY'
import hashlib, pathlib, re, subprocess, sys
_, tool, path = sys.argv
wasm = pathlib.Path(path).read_bytes()
assert hashlib.sha256(wasm).hexdigest() == "6473402e94588dce6754eecbc64764b3d9474192a8e0710429fbcb28abb0fbfb"
# One segment, table 0, i32.const 1, end. Entries start at slot 1.
assert wasm[0x30fd:0x3102] == bytes.fromhex("01 00 41 01 0b")
stream = iter(wasm[0x3102:])
def uleb():
    value = 0
    for shift in range(0, 35, 7):
        byte = next(stream)
        value |= (byte & 127) << shift
        if byte < 128:
            return value
    raise ValueError("invalid function index")
table = [None] + [uleb() for _ in range(uleb())]
assert table[497] == 1250
text = subprocess.check_output([tool, "-d", "--no-show-raw-insn", path], text=True)
functions = re.split(r"(?m)^(?=[0-9a-f]+ <)", text)[2:]
for index in (1252, 3377, table[497], 1248, 180, 10383):
    print(index, functions[index - 12])
PY
```

## What still varies

The [Lean proof](../../SafeVote/Format2/DraftChoices.lean) connects each
mark to membership. The [fixture](../../tests/AuthenticatedDraft.lean)
checks common prefixes, repeated names and different orders. Neither
establishes constant time. An empty selection skips the inner comparisons.
[Token lengths](../../SafeVote/Cbor/Codec.lean) range from 1 to 64 bytes.
Shared prefixes can change the number of bytes read. Parsing, duplicate
checks, early rejection, list allocation and reference counting also
remain outside the fixed pair count.

This is a static inspection. It measures no device timings. On a shared
host, process scheduling, browser compilation and garbage collection can
mask small differences. A timing comparison should hold the contest,
selection count and name lengths fixed, vary the common prefix and match
position separately, and repeat on the target devices.
