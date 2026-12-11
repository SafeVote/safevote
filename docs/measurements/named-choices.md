# How the draft scans named choices

For an accepted contest with **C** canonical options and **S** selected
names, the draft compares **C × S** pairs of names in one pass. It reads
65 byte pairs for each comparison. Neither a differing byte nor a matching
name ends a scan early in the inspected Wasm. The number of selected names
still affects the work.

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

[ChoiceWork](../../SafeVote/Format2/ChoiceWork.lean) bounds that scan on
accepted input. The signed profile allows at most 1,024 options per
contest. The private wire allows at most 1,024 selected names per contest
and 2,048 across the ballot. That gives at most 1,048,576 comparisons per
contest and 2,097,152 per ballot, or 68,157,440 and 136,314,880 byte pairs
respectively.

## Compiled token validation and matching

For an accepted identifier, the private JSON envelope checks each byte with
`tokenByte`. Typed JSON and CBOR decoding use `isToken`, which walks the
bytes with the same predicate. The compiler applies the proved
`tokenByte_eq_class` identity in [Codec.lean](../../SafeVote/Cbor/Codec.lean).
The predicate accepts the same alphabet. The observed Wasm checks digits,
letters, the adjacent dash and dot, underscore and colon without exiting
early on a character class.

The 11 December 2026 HACL* draft was 3,954,705 bytes, SHA-256
`fa4381c6f9c87e82f03a19f73da6cab85c3d0b32bc63343cbd19737052644da5`.
All indices and hexadecimal instruction offsets below are specific to it.

| Step | Observation |
| --- | --- |
| JSON envelope | The loop in 1282 calls `tokenClass` (418) at `df592`. The 34 instructions from `330aa` to `330e2` include two equalities, three unsigned range checks and four ORs. LLVM combined both letter ranges by masking with 223. |
| Typed validation | `isToken` (420) passes the closure at `801f34` to `allBytes` (417) at `331d1`. Its table entry 207 points to `tokenClass___boxed` (419). The 47 instructions from `330e5` to `33135` include the same five checks and five Wasm `select` operations (opcode `1b`). Both classifiers have no branch, call, lookup table or early return. The outer validator still checks lengths and stops on invalid bytes. |
| Prepare one key | `prepare` (924) obtains the UTF-8 bytes at `74e0b`. The shared zero template takes the copy path (199 at `74e34`). The length is stored at `74e41`, then `copySlice` (203 at `74e56`) writes the name starting at byte 1. Preparation still branches on reference counts and copies a variable number of bytes. |
| Build the marks once | `align` (1259) calls 1255 at `d740e` to prepare selected names and 1257 at `d741a` to build the row. It sums that row with 7166 at `d745e` and checks the count before recursing at `d758f`. |
| Visit every pair | In 1257 the outer loop at `d6b0e` visits canonical options. It calls `prepare` (924) at `d6c0d`. The inner loop at `d6c19` tests the list tag, calls `equal` (925) at `d6c4e`, ORs the result at `d6c56` and advances to the tail. The branch at `d6c5d` is unconditional. |
| Compare both keys | In 925 the first two loads are at `74e92` and `74e97`, the last two at `75191` and `75196`. All 390 instructions match the expected sequence. They include 130 local reads, 130 single-byte loads at offsets 80 through 16 on both keys, 65 equalities, 64 ANDs and the final `end` at `7519b`. |

This observation covers the emitted Wasm instructions. It gives no
device timing guarantee. Decoding, validation of malformed input, copying,
padding, allocation and the number and lengths of selected names can
still affect the work.

The [native benchmark](../benchmark.md#how-much-does-the-identifier-alphabet-matter) compares equal-length names drawn from different parts of the alphabet.

### Repeat the inspection

Run `python3 wasm/build.py --draft --keep-link-map` with the pinned build
inputs. The map starts CODE at `57d3`, five bytes before its payload.
This digest-specific check uses Python 3 and Homebrew LLVM 23.1.4. That
disassembler prints the untyped `select` opcode as `f32.select`.
Recheck the addresses and instructions if the digest changes.

```sh
python3 - <<'PY'
import hashlib, pathlib, re, subprocess
wasm = pathlib.Path("build/wasm/draft.wasm")
raw = wasm.read_bytes()
digest = hashlib.sha256(raw).hexdigest()
print(digest, len(raw))
assert digest == "fa4381c6f9c87e82f03a19f73da6cab85c3d0b32bc63343cbd19737052644da5"
table = pathlib.Path(f"build/wasm-maps/draft.wasm.{digest}.map").read_text().splitlines()
tool = "/opt/homebrew/opt/llvm/bin/llvm-objdump"
def body(name):
    line, = [s for s in table if s.endswith("_" + name)]
    _, offset, size, symbol = line.split()
    start = int(offset, 16) + 5
    stop = start + int(size, 16)
    text = subprocess.check_output([tool, "-d", "--no-show-raw-insn",
        f"--start-address={start}", f"--stop-address={stop}", wasm], text=True)
    return [(int(pc, 16), " ".join(op.split())) for pc, op in
            re.findall(r"(?m)^ +([0-9a-f]+): +(.*)$", text)]

for name, length, selects in [("Cbor_tokenClass", 34, 0), ("Cbor_tokenClass___boxed", 47, 5)]:
    instructions = body(name)
    ops = [op.split()[0] for _, op in instructions]
    assert len(ops) == length and ops[-1] == "end"
    assert ops.count("i32.eq") == 2 and ops.count("i32.lt_u") == 3
    assert ops.count("i32.or") == (0 if selects else 4)
    allowed = {"local.get", "local.tee", "i32.const", "i32.add", "i32.shr_u",
               "i32.and", "i32.or", "i32.eq", "i32.lt_u", "end"}
    assert sum(raw[pc] == 0x1b for pc, _ in instructions) == selects
    assert all(raw[pc] == 0x1b or op.split()[0] in allowed for pc, op in instructions)
    print(name, length, "instructions, no branches")
assert (0xdf592, "call 418") in body("DraftSelection_envelope_spec__0")
assert (0x331d1, "call 417") in body("Cbor_isToken")
# The first data segment starts at 0x38e89c in the file and 0x800000 in memory.
# The closure starts at 0x801f34. Its function-table slot is at byte 8.
assert (0x331bd, "i32.const 8396596") in body("Cbor_isToken")
slot = 0x38e89c + (0x801f34 - 0x800000) + 8
assert int.from_bytes(raw[slot:slot+4], "little") == 207
# One active element segment starting at table index 1, 4,965 ULEB128 entries.
assert raw[0x3108:0x310f] == bytes.fromhex("01 00 41 01 0b e5 26")
p = 0x310f
for i in range(1, 208):
    n = shift = 0
    while True:
        b = raw[p]
        p += 1
        n |= (b & 127) << shift
        if b < 128: break
        shift += 7
assert n == 419
prepare = dict(body("ChoiceName_prepare"))
assert prepare[0x74e0b] == "call 176" and prepare[0x74e34] == "call 199"
assert prepare[0x74e41] == "i32.store8 16" and prepare[0x74e56] == "call 203"
align = dict(body("DraftChoices_align___redArg"))
assert [align[pc] for pc in (0xd740e, 0xd741a, 0xd745e, 0xd758f)] == [
    "call 1255", "call 1257", "call 7166", "call 1259"]
columns = dict(body("DraftChoices_columns_spec__1"))
assert all(columns[pc].split()[0] == "loop" for pc in (0xd6b0e, 0xd6c19))
assert columns[0xd6c0d] == "call 924" and columns[0xd6c4e] == "call 925"
assert columns[0xd6c56] == "i32.or" and columns[0xd6c5d].split()[:2] == ["br", "1"]
expected = []
for i in range(80, 15, -1):
    expected += ["local.get 1", f"i32.load8_u {i}", "local.get 0", f"i32.load8_u {i}", "i32.eq"]
    if i < 80: expected.append("i32.and")
assert [op for _, op in body("ChoiceName_equal")] == expected + ["end"]
print("ChoiceName.equal reads both keys at all 65 offsets")
PY
```

## Earlier unrolled comparison

Before the alphabet check changed, the draft at `821b89e` measured
3,954,680 bytes, SHA-256
`4601027c03680faa2057978fd7444a806557b1c2b92828d10415474417924ecf`.
It read the same 65 byte pairs. Its token classifier could return as
soon as it recognized a digit, uppercase letter or lowercase letter.
The original offsets are in `git show 821b89e:docs/measurements/named-choices.md`.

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
Decoding and copying names, looking up contest IDs, rejecting
invalid input, allocating lists and managing references remain outside
the fixed-width comparison. The [name tests](../../tests/ChoiceName.lean)
and [draft tests](../../tests/AuthenticatedDraft.lean) check behavior.

This static inspection establishes no device timing guarantee. A browser
may compile Wasm differently on each target. For a timing comparison, hold
the contest, selection count and name lengths fixed, vary common prefixes
and match positions separately, and repeat on the target devices.
