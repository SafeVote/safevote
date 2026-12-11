# How the draft scans named choices

For an accepted contest with **C** canonical options and **S** selected
names, the draft compares **C × S** pairs of names in one pass. It reads
65 byte pairs for each comparison. Neither a differing byte nor a matching
name ends a scan early in the inspected Wasm. The number of selected names
still affects the work.

## Inspection on 11 December 2026

The installed HACL* `draft.wasm` was 3,954,134 bytes, SHA-256
`1558c07c964cdcdb39c3f10bdab95fb5e838c0139aa614023e95371d89757293`.
The function indices and hexadecimal offsets in this section apply only
to that binary.

[ChoiceName](../../SafeVote/Format2/ChoiceName.lean) prepares each name
as one length byte, the UTF-8 bytes and enough zero padding to fill 65
bytes. [DraftChoices](../../SafeVote/Format2/DraftChoices.lean) makes a
mark for every canonical option and compares their sum with the number of
selected names. Because the checked definition has distinct option names,
a duplicate or an unknown selection makes that sum too small. Lean proves
this equivalence in `columns_complete`.

| Step | Evidence in the installed draft |
| --- | --- |
| Build the marks once | `align` (1259) calls 1255 at `d7239` to prepare the selected names and 1257 at `d7245` to build the row. It sums that row with 7166 at `d7289` and checks the count before recursing at `d73ba`. |
| Visit every pair | In 1257 the outer loop at `d6939` visits canonical options. It clears the accumulator at `d6a32` and calls `prepare` (925) at `d6a38`. The inner loop at `d6a44` tests the list tag, calls `equal` (927) at `d6a79`, ORs the result at `d6a81` and advances to the tail. The branch at `d6a88` is unconditional. |
| Set the fixed width | Function 927 passes 131 (Lean's tagged natural number `2 × 65 + 1`) and a zero accumulator to `scan` (926) at `7505d`. Only after it returns does `i32.eqz` at `75063` decide equality. |
| Read both keys | Starting at `74f8c`, the small-natural path checks for tagged zero (1), subtracts 2 and shifts right one bit to obtain indices 64 through 0. The `i32.load8_u` instructions at `7503d` and `75045` read one byte from each key at that index. `i32.xor` and `i32.or` accumulate differences. The branch at `7504e` goes back unconditionally. The loaded bytes affect neither the addresses nor the exit test. |

[ChoiceWork](../../SafeVote/Format2/ChoiceWork.lean) bounds that scan on
accepted input. The signed profile allows at most 1,024 options per
contest. The private wire allows at most 1,024 selected names per contest
and 2,048 across the ballot. That gives at most 1,048,576 comparisons per
contest and 2,097,152 per ballot, or 68,157,440 and 136,314,880 byte pairs
respectively.

## Repeat the inspection

These commands use the matching generated C, Node, Python 3 and Homebrew
LLVM 23.1.4. They check the digest and imported function count before
printing the relevant functions of the stripped module. For another
build, retain the temporary `reactor.map` produced by the
[builder](../../wasm/build.py) to identify the functions again. In this
sample, add five to the map's hexadecimal code offsets to get the LLVM
function headers. The map lists `scan`, `equal`, the two `columns` loops
and `align` at `74f74`, `7504d`, `d676b`, `d692d` and `d6c22`.

```sh
C=.lake/build/ir/SafeVote/Format2
sed -n '128,154p;187,196p' "$C/ChoiceName.c"
sed -n '75,95p;257,266p;427,441p' "$C/DraftChoices.c"
D=/opt/homebrew/opt/llvm/bin/llvm-objdump
W=build/wasm/draft.wasm
node -e 'const m = new WebAssembly.Module(require("fs").readFileSync(process.argv[1]))
  require("assert").strictEqual(WebAssembly.Module.imports(m).filter(x => x.kind === "function").length, 12)' "$W"
python3 - "$D" "$W" <<'PY'
import hashlib, pathlib, re, subprocess, sys
_, tool, path = sys.argv
wasm = pathlib.Path(path).read_bytes()
assert hashlib.sha256(wasm).hexdigest() == "1558c07c964cdcdb39c3f10bdab95fb5e838c0139aa614023e95371d89757293"
text = subprocess.check_output([tool, "-d", "--no-show-raw-insn", path], text=True)
functions = re.split(r"(?m)^(?=[0-9a-f]+ <)", text)[2:]
for index, offset in [(1259, 0xd6c22), (1255, 0xd676b), (1257, 0xd692d),
                      (925, 0x74f2f), (927, 0x7504d), (926, 0x74f74), (7166, 0x281fcb)]:
    body = functions[index - 12]
    assert int(body.split()[0], 16) == offset + 5
    print(index, body)
PY
```

## Earlier two-scan sample

The earlier HACL* draft at `a743da5` was 3,952,577 bytes, SHA-256
`6473402e94588dce6754eecbc64764b3d9474192a8e0710429fbcb28abb0fbfb`.
It checked each selected name against all canonical names (1250), then
checked each canonical name against all selected names to build the marks
(1248). Both loops visited every pair. Inside each comparison, Lean's
[string equality helper](https://github.com/leanprover/lean4/blob/611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9/src/include/lean/lean.h#L1551-L1558)
checked pointer and length first. For equal lengths at different addresses,
the [runtime](https://github.com/leanprover/lean4/blob/611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9/src/runtime/object.cpp#L2188-L2190)
called `memcmp` (180 to 10383). The branch at `385ea9` could exit on the
first differing byte. The original table and reproduction commands are in
`git show 8c67dcb:docs/measurements/named-choices.md`.

## What still varies

An empty selection skips the inner comparisons.
[Token lengths](../../SafeVote/Cbor/Codec.lean) range from 1 to 64 bytes.
Decoding, copying and padding names, looking up contest IDs, rejecting
invalid input, allocating lists and managing references remain outside
the fixed-width comparison. The [name tests](../../tests/ChoiceName.lean)
and [draft tests](../../tests/AuthenticatedDraft.lean) check behavior.

This static inspection establishes no device timing guarantee. A browser
may compile Wasm differently on each target. For a timing comparison, hold
the contest, selection count and name lengths fixed, vary common prefixes
and match positions separately, and repeat on the target devices.
