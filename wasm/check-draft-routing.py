"""Check direct calls in the final stripped HACL* draft using its own LLD map.

The pinned SDK disassembles the exact bytes hashed here. The map is trusted
build output, not an authenticated symbol table. Check its layout against
every body before using its input symbols. Checked bodies must call directly.
Check the initial table binding for the scalar byte selector. This does not
trace dynamic dispatch in Lean, follow libc or establish execution time.
"""
import argparse
from collections import Counter
from hashlib import sha256
import os
from pathlib import Path
import re
import subprocess


def require(ok, message):
    if not ok:
        raise ValueError(message)


def uint(data, pos):
    """Unsigned LEB128 lengths and indices in the core Wasm framing."""
    value = 0
    for shift in range(0, 35, 7):
        if pos >= len(data):
            break
        b = data[pos]
        pos += 1
        value |= (b & 127) << shift
        if b < 128 and value < 2**32:
            return value, pos
    raise ValueError("Invalid Wasm length or index")


def section(module, link_map, name, tag):
    rows = re.findall(rf"(?m)^ *- +([0-9a-f]+) +([0-9a-f]+) {name}$", link_map)
    require(len(rows) == 1, f"Missing or ambiguous {name} section")
    offset, size = (int(x, 16) for x in rows[0])
    length, start = uint(module, offset + 1)
    require(module[offset] == tag and start + length == offset + size <= len(module),
            f"Wrong {name} section extent")
    return start - offset, start, start + length


def check_memory(module, link_map):
    """One unshared wasm32 memory. Global zero is the stack pointer used by the checked frames."""
    _, pos, end = section(module, link_map, "MEMORY", 5)
    require(module[pos:pos+2] == b"\x01\x01", "Expected one bounded wasm32 memory")
    initial, pos = uint(module, pos + 2)
    maximum, pos = uint(module, pos)
    require(pos == end and 128 < initial <= maximum == 4096, "Unexpected draft linear memory bounds")
    _, pos, end = section(module, link_map, "GLOBAL", 6)
    count, pos = uint(module, pos)
    # mutable i32, i32.const 8388608 (positive signed LEB), end
    require(count and module[pos:end].startswith(bytes.fromhex("7f 01 41 80 80 80 04 0b")),
            "Unexpected draft stack pointer initializer")
    _, pos, end = section(module, link_map, "DATA", 11)
    count, pos = uint(module, pos)
    require(count > 0, "Missing static data")
    for _ in range(count):
        require(module[pos:pos+2] == b"\x00\x41", "Expected active data in memory zero")
        address, pos = uint(module, pos + 2)
        require(module[pos:pos+1] == b"\x0b", "Expected a constant data address")
        size, pos = uint(module, pos + 1)
        require(8388608 <= address and address + size <= initial * 65536 and pos + size <= end,
                "Static data overlaps draft stack or exceeds initial memory")
        pos += size
    require(pos == end, "Unexpected draft data segment extent")


def index(module, link_map):
    require(module[:8] == b"\0asm\x01\0\0\0", "Expected a core Wasm module")
    # LLD's CODE section offset includes the section header, but individual
    # input offsets omit it. Body sizes include each body's own length field.
    _, pos, end = section(module, link_map, "IMPORT", 2)
    imports, pos = uint(module, pos)
    for _ in range(imports):
        for _ in range(2):  # module and field name
            length, pos = uint(module, pos)
            pos += length
        require(pos < end and module[pos] == 0, "Expected only function imports")
        _, pos = uint(module, pos + 1)
    require(pos == end, "Wrong import count")
    header, pos, end = section(module, link_map, "CODE", 10)
    count, pos = uint(module, pos)
    rows = re.findall(r"(?m)^ *- +([0-9a-f]+) +([0-9a-f]+) +.+:\(([^()\n]+)\)$",
                      link_map.split(" CODE\n", 1)[1].split(" DATA\n", 1)[0])
    require(len(rows) == count, "Wrong number of linked functions")
    names = ["<import>"] * imports
    offsets = []
    for off, size, name in rows:
        length, start = uint(module, pos)
        require(int(off, 16) + header == pos and int(size, 16) == start + length - pos,
                f"Wrong linked body range for {name}")
        offsets.append(pos)
        names.append(name)
        pos = start + length
    require(pos == end, "Wrong CODE extent")
    return names, offsets


PROFILE = "lp_safevote_SafeVote_Profile_"
SCALAR = PROFILE + "Scalar256_"
POWER = "__wrap_" + SCALAR + "power"
PRODUCT = POWER + "Product"
PRIVATE = "lp_safevote___private_SafeVote_Format2_"
CONTEST = "_0__SafeVote_Format2_ContestProof_"
LIFT = PRIVATE + "ContestProof" + CONTEST
DRAW = LIFT + "liftedDraw___redArg"
BUILD = "__private_SafeVote_Format2_ContestProof" + CONTEST + "buildPart_spec__"
COLUMNS = "lp_safevote_List_mapTR_loop___at___00" + BUILD
PROOFS = "lp_safevote_List_mapM_loop___at___00" + BUILD + "2"
PROOF = PRIVATE + "ProofAssembly" + CONTEST
PROVE = "lp_safevote_SafeVote_Format2_ContestProof_proveFixed"
SCAN = "lp_safevote_SafeVote_Format2_SimulationScan_"
HACL = "Hacl_Bignum4096_32_"
EXP = HACL + "mod_exp_consttime_precomp"
WIPE = "clear_hacl_stack"
SETUP = ["lean_nat_log2", "lean_uint32_of_big_nat", "words", HACL + "mont_ctx_init"]


def scalar(file, name):
    return f"lp_safevote___private_SafeVote_Profile_Scalar{file}_0__SafeVote_Profile_Scalar256_{name}"


# Only generated Lean callers may omit these runtime calls from the comparison.
# Adapter and HACL* bodies account for every call, including allocation.
HOUSEKEEPING = {"lean_inc_heartbeat", "lean_dec_ref_cold", "lean_free_object", "lean_alloc_object",
                "malloc", "lean_internal_panic_out_of_memory", "l_List_reverse___redArg"}
SUB = scalar("Sub", "subBytes")
ADD = scalar("Add", "addBytes")
ROUNDS = scalar("Mul", "rounds")
MASK = scalar("256", "selected")
BYTE_MASK = MASK + "___lam__0___boxed"
ZIP = "l___private_Init_Data_List_Impl_0__List_zipWithTR_go___redArg"
SUM = "lp_safevote_List_foldl___at___00__private_SafeVote_Format2_ProofAssembly" + CONTEST + "sumC_spec__0"
MAP = "lp_safevote_List_mapTR_loop___at___00SafeVote_Format2_"
LOOP = MAP + "SimulationScan_scan_spec__0"
RELEASE = MAP + "ContestProof_proveFixed_spec__0"
RESPONSES = MAP + "ContestProof_responses_spec__0"
MARK = scalar("Mark", "markBytes")
KMUL = "Hacl_Bignum_Karatsuba_bn_karatsuba_mul_uint32"
KSQR = "Hacl_Bignum_Karatsuba_bn_karatsuba_sqr_uint32"
SQUARE = "Hacl_Bignum_Multiplication_bn_sqr_u32"
INVERSE = "Hacl_Bignum_ModInvLimb_mod_inv_uint32"
EQ = "FStar_UInt32_eq_mask"
ROUTES = {
    # The column loops and the aggregate draw/proof share the same operations.
    LIFT + "buildPart": [COLUMNS + "0___redArg", COLUMNS + "1", "l_List_zipIdxTR___redArg",
                         PROOFS, DRAW, LIFT + "proveLifted", RESPONSES],
    COLUMNS + "0___redArg": [DRAW],
    COLUMNS + "1": [PROFILE + "point", PROFILE + "point", "lp_safevote_SafeVote_Format2_ContestProof_pair"],
    PROOFS: ["lean_uint64_of_big_nat", LIFT + "proveLifted", RESPONSES],
    SCALAR + "ofMark___redArg": [MARK, "lean_uint64_of_big_nat", MARK],
    DRAW: [POWER, SCALAR + "ofMark___redArg", PRODUCT],
    LIFT + "proveLifted": [PROVE],
    PROVE: [SCAN + "scan", PROOF + "emit", "lean_apply_3", SUM, SUB, SCALAR + "mul", SUB,
            SCAN + "scan", RELEASE],
    SUM: [ADD, ADD],
    SCALAR + "mul": ["lean_byte_array_data", ROUNDS],
    ROUNDS: ["lean_nat_big_eq", "lean_nat_big_sub", ROUNDS, ADD, MASK, ADD],
    SCAN + "scan": ["l_List_zipIdxTR___redArg", LOOP],
    LOOP: ["lean_uint64_of_big_nat", "lean_uint64_of_big_nat", SCAN + "selectPair"],
    SCAN + "selectPair": [SCALAR + "selectEq"] * 2,
    SCALAR + "selectEq": [MASK],
    MASK: ["lean_byte_array_data", "lean_array_to_list"] * 2 + [ZIP, "lean_array_mk", "lean_byte_array_mk"],
    BYTE_MASK: [],
    PROOF + "emit": [PROFILE + "mul", PROOF + "encodeBranch"],
    PROOF + "encodeBranch": [PRODUCT, PROFILE + "point"] * 2 + ["lean_byte_array_copy_slice"],
    RELEASE: ["lp_safevote_SafeVote_Format2_ContestProof_reveal"] * 2,
    # The ordinary fallback belongs only to the general modulus wrapper.
    "__wrap_lean_nat_powmod": [
        "lean_nat_big_eq", "lean_nat_powmod", "lean_nat_big_lt", "lean_nat_log2",
        "lean_nat_big_eq", "lean_nat_big_sub", "lean_nat_big_div", "lean_nat_big_eq",
        "lean_dec_ref_cold", "lean_dec_ref_cold", *SETUP, "words", "words", EXP, "words", EXP,
        "take_result"],
    "words": ["lean_nat_big_shiftr", "lean_uint32_of_big_nat", "lean_dec_ref_cold"] * 2,
    "take_result": ["lean_nat_shiftl", "lean_big_usize_to_nat", "lean_dec_ref_cold",
                    "lean_big_usize_to_nat", "lean_nat_big_add", "lean_nat_big_add",
                    "lean_dec_ref_cold", "lean_dec_ref_cold"],
    POWER: ["safevote_power_bytes"],
    "safevote_power_bytes": ["lean_nat_big_lt", *SETUP, "power_words", "take_result"],
    PRODUCT: ["lean_nat_big_lt", "lean_nat_big_lt", *SETUP, "power_words", "power_words",
              HACL + "mul", WIPE, HACL + "mod_precomp", WIPE, "take_result"],
    "power_words": ["words", EXP, WIPE],
    WIPE: [],
    EXP: ["exp_consttime_precomp"],
    HACL + "mul": [KMUL],
    HACL + "mod_precomp": ["areduction", KMUL, "reduction"],
    HACL + "mont_ctx_init": ["calloc", "calloc", EQ, HACL + "add_mod", INVERSE, "malloc"],
    # Inside the library check the direct target set, independent of how
    # many static sites result from unrolling or recursion.
    "exp_consttime_precomp": {KMUL, KSQR, "reduction", "areduction", EQ},
    KMUL: {KMUL},
    KSQR: {KSQR, SQUARE},
    SQUARE: ["printf", "exit"],  # HACL*'s size-error path
    INVERSE: [],
    HACL + "add_mod": [],
    EQ: [],
    "reduction": [],
    "areduction": [],
}


def clear_loop(address, size, counter, pointer):
    """Pinned clang clears eight 32-bit words per iteration, counting up to zero."""
    ops = [f"i32.const {-size}", f"local.set {counter}", "loop",
           *address, f"local.get {counter}", "i32.add", f"local.tee {pointer}"]
    for offset in range(0, 32, 4):
        if offset:
            ops.append(f"local.get {pointer}")
        ops.extend([f"i32.const {size + offset}", "i32.add", "i32.const 0", "i32.store 0"])
    return [*ops, f"local.get {counter}", "i32.const 32", "i32.add",
            f"local.tee {counter}", "br_if 0", "end"]


# Pinned wasm32 layout, measured in bytes below the caller's stack pointer.
# The 14,336-byte exponent frame calls reduction (+512) or Karatsuba
# (+0 at each recursion) with a 16-word square leaf (+16 + 2*16*4).
# Review changes to these frames even if the direct-call graph is unchanged.
FRAMES = {
    EXP: 0, EQ: 0, KMUL: 0, KSQR: 0, SQUARE: 16, "exp_consttime_precomp": 14336,
    "reduction": 512, "areduction": 512, HACL + "mul": 2048, HACL + "mod_precomp": 4608,
}


def check_context(name, ops):
    if name == HACL + "mont_ctx_init":
        requests = [ops[max(0, i - (2 if op == "call calloc" else 1)):i+1]
                    for i, op in enumerate(ops) if op in ("call calloc", "call malloc")]
        require(requests == [["i32.const 128", "i32.const 4", "call calloc"]] * 2 +
                [["i32.const 16", "call malloc"]], "Changed private Montgomery context size")


def check_frame(name, ops):
    if name not in FRAMES:
        return
    size = FRAMES[name]
    globals_used = [op for op in ops if op.startswith("global.")]
    expected = ["global.get 0", "global.set 0", "global.set 0"] if size else []
    if name == SQUARE:
        # The leaf also allocates an aligned variable-length array. These
        # instructions check its shape, not the number of words passed in.
        expected.append("global.set 0")
        extent = ["local.get 3", "local.get 9", "i32.const 2", "i32.shl", "i32.const 15",
                  "i32.add", "i32.const -16", "i32.and", "i32.sub", "local.tee 11", "global.set 0"]
        require(any(ops[i:i + len(extent)] == extent for i in range(len(ops))),
                "Changed compiled square scratch")
    require(globals_used == expected and
            (not size or ops[:3] == ["global.get 0", f"i32.const {size}", "i32.sub"]),
            f"Changed compiled stack frame in {name}")


def check_cleanup(name, ops):
    """Check contiguous instruction suffixes including the calls that own the buffers.

    These are deliberately specific to the pinned SDK's frame layout. Counting
    stores alone would miss a repeated offset or a wipe of the wrong factor.
    """
    if name == WIPE:
        # Stack-first Wasm link. Reject the whole helper on any change,
        # including a skip, a different interval or a missing bounds guard.
        expected = [
            "global.get 0", "i32.const 16384", "i32.sub", "local.tee 0", "global.set 0",
            "block", "block", "local.get 0", "i32.const 0", "i32.le_u", "br_if 0",
            "local.get 0", "local.tee 1", "i32.const 8388608", "i32.const -16384",
            "i32.add", "i32.le_u", "br_if 1", "end", "unreachable", "end",
            "local.get 1", "i32.const 0", "i32.const 16384", "memory.fill 0",
            "local.get 0", "i32.const 16384", "i32.add", "global.set 0", "end",
        ]
        require(ops == expected, "Changed compiled HACL* scratch cleanup")
        return
    if name == "power_words":
        expected = ["i32.const 256", "local.get 4", "local.get 3", f"call {EXP}", f"call {WIPE}"]
        for offset in range(0, 32, 4):
            expected.extend(["local.get 4", "i32.const 0", f"i32.store {offset}"])
        expected.extend(["local.get 4", "i32.const 32", "i32.add", "global.set 0", "end"])
    elif name == "take_result":
        expected = [*clear_loop(["local.get 0"], 512, 2, 5),
                    *clear_loop(["local.get 1"], 512, 2, 5), "local.get 3", "end"]
    elif name in ("safevote_power_bytes", PRODUCT):
        product = name == PRODUCT
        frame = ["local.get 4" if product else "local.get 2"]
        base = [*frame, "i32.const 2560" if product else "i32.const 512", "i32.add"]
        expected = ["local.get 0", "local.get 1", *base]
        if product:
            left = [*frame, "i32.const 2048", "i32.add"]
            right = [*frame, "i32.const 1536", "i32.add"]
            wide = [*frame, "i32.const 512", "i32.add"]
            # Only the address of the public Montgomery context varies with the link.
            ops = ["i32.load" if re.fullmatch(r"i32\.load [0-9]+", op) else op for op in ops]
            expected.extend([*left, "call power_words", "local.get 2", "local.get 3",
                             *base, *right, "call power_words", *left, *right, *wide,
                             f"call {HACL}mul", f"call {WIPE}", *clear_loop(left, 512, 3, 1),
                             *clear_loop(right, 512, 3, 1), "i32.const 0", "i32.load",
                             *wide, *frame, f"call {HACL}mod_precomp", f"call {WIPE}",
                             *clear_loop(wide, 1024, 3, 1)])
        else:
            expected.extend([*frame, "call power_words"])
        expected.extend([*base, *frame, "call take_result", "local.set 1", *frame,
                         "i32.const 3072" if product else "i32.const 1024", "i32.add",
                         "global.set 0", "local.get 1", "return", "end", "unreachable", "end"])
    else:
        return
    require(ops[-len(expected):] == expected, f"Changed compiled buffer cleanup in {name}")


def check_body(name, body, names):
    calls = []
    ops = []
    for line in body.splitlines():
        if not line.strip() or line.lstrip().startswith(".local "):
            continue
        op = line.partition(":")[2].partition("#")[0].split()
        require(op and op[0] != "<unknown>", f"Unrecognized instruction in {name}")
        if "call" in op[0]:
            require(len(op) == 2 and op[0] == "call" and op[1].isdigit()
                    and int(op[1]) < len(names), f"Unexpected call form in {name}")
            target = names[int(op[1])]
            op = ["call", target]
            if not (name.startswith("lp_safevote_") and target in HOUSEKEEPING):
                calls.append(target)
            if name == "power_words" and target == EXP:
                require(len(ops) >= 3 and ops[-3] == ["i32.const", "256"] and
                        all(o[0] == "local.get" for o in ops[-2:]), "Expected 256-bit HACL* power")
        ops.append(op)
    expected = ROUTES[name]
    actual = set(calls) if isinstance(expected, set) else calls
    require(actual == expected, f"Unexpected linked calls in {name}: {calls}")
    return [" ".join(op) for op in ops]


def mask_slot(module, link_map, names):
    """Pinned LLD emits one active function-index segment for table 0, starting at 1."""
    _, pos, end = section(module, link_map, "ELEM", 9)
    data = module[pos:end]
    require(data.startswith(bytes.fromhex("01 00 41 01 0b")), "Changed draft element segment")
    count, pos = uint(data, 5)
    slots = []
    for slot in range(1, count + 1):
        target, pos = uint(data, pos)
        require(target < len(names), "Invalid draft function index")
        if names[target] == BYTE_MASK:
            slots.append(slot)
    require(pos == len(data) and len(slots) == 1, "Missing or ambiguous byte selector slot")
    return slots[0]


def check_selector(name, ops, module, link_map, names):
    if name == SCALAR + "selectEq":
        expected = ["local.get 1", "local.get 0", "i64.eq", "local.get 2", "local.get 3",
                    f"call {MASK}", "end"]
    elif name == MASK:
        # Lean closure with arity three and one captured value (the boxed bit).
        # Resolve both relocations instead of assuming stable table or data addresses.
        slot = mask_slot(module, link_map, names)
        rows = re.findall(rf"(?m)^ *([0-9a-f]+) +[0-9a-f]+ +10 +{MASK}___closed__0_value$", link_map)
        require(len(rows) == 1, "Missing or ambiguous scalar zip accumulator")
        expected = [
            "i32.const 20", "call lean_alloc_object", "local.tee 3", "i32.const 65539", "i32.store 12",
            "local.get 3", f"i32.const {slot}", "i32.store 8", "local.get 3",
            "i64.const -792633534417207295", "i64.store 0:p2align=2",
            "local.get 3", "local.get 0", "i32.const 1", "i32.shl", "i32.const 1", "i32.or",
            "i32.store 16", "local.get 3", "local.get 1", "call lean_byte_array_data",
            "call lean_array_to_list", "local.get 2", "call lean_byte_array_data",
            "call lean_array_to_list", f"i32.const {int(rows[0], 16)}", f"call {ZIP}",
            "call lean_array_mk", "call lean_byte_array_mk", "end",
        ]
    elif name == BYTE_MASK:
        # After unboxing, combine y & (bit - 1) with x & (0 - bit), then box one byte.
        expected = [
            "local.get 2", "i32.const 1", "i32.shr_u", "local.get 0", "i32.const 1", "i32.shr_u",
            "local.tee 0", "i32.const -1", "i32.add", "i32.and", "local.get 1", "i32.const 1",
            "i32.shr_u", "i32.const 0", "local.get 0", "i32.sub", "i32.and", "i32.or",
            "i32.const 1", "i32.shl", "i32.const 510", "i32.and", "i32.const 1", "i32.or", "end",
        ]
    else:
        return
    require(ops == expected, f"Changed compiled scalar selector in {name}")


def check(module, link_map, disassembly):
    names, offsets = index(module, link_map)
    counts = Counter(names)
    for name in set(ROUTES).union(*ROUTES.values()):
        require(counts[name] == 1, f"Missing or ambiguous linked function: {name}")
    labels = list(re.finditer(r"(?m)^([0-9a-f]+) <([^>\n]*)>:$", disassembly))
    require(len(labels) == len(offsets) + 1 and labels[0][2] == "CODE",
            "Incomplete Wasm disassembly")
    for i, (label, offset, name) in enumerate(zip(labels[1:], offsets, names[-len(offsets):]), 1):
        require(int(label[1], 16) == offset and label[2] in ("", name),
                f"Wrong disassembly label for {name}")
        if name in ROUTES:
            end = labels[i + 1].start() if i + 1 < len(labels) else len(disassembly)
            ops = check_body(name, disassembly[label.end():end], names)
            check_selector(name, ops, module, link_map, names)
            check_context(name, ops)
            check_frame(name, ops)
            check_cleanup(name, ops)


def read_map(link_map, digest):
    header, newline, raw = link_map.read_bytes().partition(b"\n")
    expected = f"# SafeVote draft v1 {digest} {sha256(raw).hexdigest()}".encode("ascii")
    require(newline and header == expected,
            "Missing or mismatched draft map binding. Rebuild with --draft --keep-link-map")
    return raw.decode()


def objdump_path(root):
    sdk = Path(os.environ.get("WASI_SDK_PATH", root / "wasm-deps/wasi-sdk"))
    return sdk / "bin/llvm-objdump"


def main():
    build = Path(__file__).resolve().parents[1] / "build"
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("draft", nargs="?", type=Path, default=build / "wasm/draft.wasm")
    parser.add_argument("map", nargs="?", type=Path)
    parser.add_argument("objdump", nargs="?", type=Path)
    args = parser.parse_args()
    module = args.draft.read_bytes()
    digest = sha256(module).hexdigest()
    root = args.draft.parent.parent
    link_map = args.map or root / "wasm-maps" / f"{args.draft.name}.{digest}.map"
    tool = args.objdump or objdump_path(root)
    try:
        symbols = read_map(link_map, digest)
        check_memory(module, symbols)
        text = subprocess.check_output([tool, "-d", "--no-show-raw-insn", "-"], input=module)
        check(module, symbols, text.decode())
    except ValueError as error:
        raise SystemExit(str(error)) from error
    print(f"Checked {len(ROUTES)} linked draft callers, SHA-256 {digest}")


if __name__ == "__main__":
    main()
