# How the draft scans named choices

For an accepted contest with **C** canonical options and **S** selected
names, the draft compares **C × S** pairs of names in one pass. It reads
65 byte pairs for each comparison. Neither a differing byte nor a matching
name ends a scan early in the inspected Wasm. The number of selected names
still affects the work.

## Inspection on 11 December 2026

The optimized HACL* `draft.wasm` was 3,954,680 bytes, SHA-256
`4601027c03680faa2057978fd7444a806557b1c2b92828d10415474417924ecf`.
The function indices and hexadecimal instruction offsets in this section
apply only to that binary.

[ChoiceName](../../SafeVote/Format2/ChoiceName.lean) prepares each name
as one length byte, the UTF-8 bytes and enough zero padding to fill 65
bytes. [DraftChoices](../../SafeVote/Format2/DraftChoices.lean) makes a
mark for every canonical option and compares their sum with the number of
selected names. Because the checked definition has distinct option names,
a duplicate or an unknown selection makes that sum too small. Lean proves
this equivalence in `columns_complete`.

The optimized comparison spells out all 65 steps. Lean proves in
`equal_eq_scan` that it gives exactly the same answer as the earlier
loop. LLVM emits one straight sequence of loads and comparisons.

| Step | Evidence in the optimized draft |
| --- | --- |
| Build the marks once | `align` (1258) calls 1254 at `d745b` to prepare selected names and 1256 at `d7467` to build the row. It sums that row with 7165 at `d74ab` and checks the count before recursing at `d75dc`. |
| Visit every pair | In 1256 the outer loop at `d6b5b` visits canonical options. It calls `prepare` (925) at `d6c5a`. The inner loop at `d6c66` tests the list tag, calls `equal` (926) at `d6c9b`, ORs the result at `d6ca3` and advances to the tail. The branch at `d6caa` is unconditional. |
| Read both keys | In 926, each key supplies one byte at each fixed offset from 80 down to 16, corresponding to positions 64 through 0 after the 16-byte object header. The first two `i32.load8_u` instructions are at `74f7d` and `74f82`, the last two at `7527c` and `75281`. |
| Combine the results | The entire body contains 130 `local.get`, 130 `i32.load8_u`, 65 `i32.eq`, 64 `i32.and` and the final `end` at `75286`. There is no call, loop, branch or early return inside `equal`. |

[ChoiceWork](../../SafeVote/Format2/ChoiceWork.lean) bounds that scan on
accepted input. The signed profile allows at most 1,024 options per
contest. The private wire allows at most 1,024 selected names per contest
and 2,048 across the ballot. That gives at most 1,048,576 comparisons per
contest and 2,097,152 per ballot, or 68,157,440 and 136,314,880 byte pairs
respectively.

## Repeat the inspection

With the [Wasm build inputs](../../wasm/README.md) available, run
`python3 wasm/build.py --draft --keep-link-map` to install the module
and keep its map locally. The map can contain local paths. The check below
uses Python 3 and Homebrew LLVM 23.1.4. It selects the map by the installed
module's SHA-256 and checks every instruction of `equal` against the
sequence above. Recheck the offsets and instruction pattern for other
builds. Here the map starts CODE at `57cd` and LLVM starts its payload at
`57d2`, a five-byte difference.

```sh
python3 - <<'PY'
import hashlib, pathlib, re, subprocess
wasm = pathlib.Path("build/wasm/draft.wasm")
digest = hashlib.sha256(wasm.read_bytes()).hexdigest()
print(digest)
table = pathlib.Path(f"build/wasm-maps/draft.wasm.{digest}.map").read_text()
line, = [s for s in table.splitlines() if s.endswith("_ChoiceName_equal")]
_, offset, size, symbol = line.split()
start = int(offset, 16) + 5
stop = start + int(size, 16)
tool = "/opt/homebrew/opt/llvm/bin/llvm-objdump"
body = subprocess.check_output([tool, "-d", "--no-show-raw-insn",
    f"--start-address={start}", f"--stop-address={stop}", wasm], text=True)
actual = [" ".join(op.split()) for op in re.findall(r"(?m)^ +[0-9a-f]+: +(.*)$", body)]
expected = []
for i in range(80, 15, -1):
    expected += ["local.get 1", f"i32.load8_u {i}", "local.get 0", f"i32.load8_u {i}", "i32.eq"]
    if i < 80:
        expected.append("i32.and")
assert actual == expected + ["end"]
print(symbol, "reads both keys at all 65 offsets")
PY
```

## Earlier one-scan loop

Before unrolling, the HACL* draft was 3,954,134 bytes, SHA-256
`1558c07c964cdcdb39c3f10bdab95fb5e838c0139aa614023e95371d89757293`.
It already built the marks in one pass (1257). Its `equal` (927) called
`scan` (926) at `7505d` with 131, Lean's tagged representation of 65.
The loop at `74f8c` decremented the counter and read byte pairs at
`7503d` and `75045`. It accumulated XOR differences with OR and branched
back unconditionally at `7504e`. Both versions read every byte pair.
Unrolling removed the counter and added 546 bytes to the module.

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
