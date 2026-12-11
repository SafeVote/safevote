#!/usr/bin/env python3
"""Check the linked arm64 simulator benchmarks after --compare-all.

    python3 scripts/check-ios-draft-routing.py [build/ios-draft-benchmark]

Use each binary's own symbols, never a separate map. Check direct B/BL
sites to the listed entries, including tail calls. This does not establish
reachability, indirect targets, input values, timing or source provenance.
"""
import argparse
from collections import defaultdict
from hashlib import sha256
from pathlib import Path
import re
import struct
import subprocess


PROFILE = "_lp_safevote_SafeVote_Profile_"
POWER = PROFILE + "Scalar256_power"
PRODUCT = POWER + "Product"
PRIVATE = "_lp_safevote___private_SafeVote_Format2_"
CONTEST = "_0__SafeVote_Format2_ContestProof_"
PROOF = PRIVATE + "ContestProof" + CONTEST
DRAW = PROOF + "liftedDraw___redArg"
LOOP = "_loop___at___00__private_SafeVote_Format2_ContestProof" + CONTEST + "buildPart_spec__"
COLUMNS = "_lp_safevote_List_mapTR" + LOOP + "0___redArg"
PROOFS = "_lp_safevote_List_mapM" + LOOP + "2"
LIFT = PROOF + "proveLifted"
FIXED = "_lp_safevote_SafeVote_Format2_ContestProof_proveFixed"
ASSEMBLY = PRIVATE + "ProofAssembly" + CONTEST
BRANCH = ASSEMBLY + "encodeBranch"
EXP = "_Hacl_Bignum4096_mod_exp_consttime_precomp"
GROUP = "_sv_hacl_powmod"
ORDINARY = "_lean_nat_powmod"


def routes(full):
    public = GROUP if full else ORDINARY
    calls = {
        PROOF + "buildPart": [COLUMNS, PROOFS, DRAW, LIFT],
        COLUMNS: [DRAW],
        DRAW: [POWER, PRODUCT],
        PROOFS: [LIFT],
        LIFT: [FIXED],
        FIXED: [ASSEMBLY + "emit"],
        ASSEMBLY + "emit": [BRANCH],
        BRANCH: [PRODUCT, PRODUCT],
        POWER: ["_safevote_power_bytes"],
        "_safevote_power_bytes": ["_power_words"],
        PRODUCT: ["_power_words", "_power_words", "_Hacl_Bignum4096_mul",
                  "_clear_hacl_stack", "_Hacl_Bignum4096_mod_precomp", "_clear_hacl_stack"],
        "_power_words": [EXP, "_clear_hacl_stack"],
        EXP: ["_exp_consttime_precomp"],
        PROFILE + "power": [public],
        PROFILE + "power___boxed": [public],
        PROFILE + "member": [public],
        PROFILE + "signatureOK": [public],
        PROFILE + "ratio": [ORDINARY],
        "_lp_safevote_SafeVote_Sig_Ed25519_decode": [ORDINARY],
        "__init_lp_safevote_SafeVote_Sig_Ed25519_decode___closed__3": [ORDINARY],
        ORDINARY: ["__ZNK4lean3mpz4powmERKS0_S2_"],
    }
    if full:
        calls[GROUP] = [ORDINARY, EXP, EXP]
    return calls


def check(binary, listing, full):
    if ("file format mach-o arm64\n" not in listing or
            not re.search(r"(?m)^MH_MAGIC_64 +ARM64 +\w+ +\S+ +EXECUTE ", listing) or
            not re.search(r"(?m)^ +platform iossimulator$", listing)):
        raise ValueError("Expected an arm64 iOS simulator executable")
    check_routes(binary, listing, routes(full), full)


def check_routes(binary, listing, expected, full, *, stubs=None, forbidden=()):
    """Match every direct site to the designated entries in one arm64 image."""
    sections = re.findall(r"sectname __text\s+segname __TEXT\s+addr (0x\w+)\s+"
                          r"size (0x\w+)\s+offset (\d+)", listing)
    if len(sections) != 1:
        raise ValueError("Missing or ambiguous text section")
    base, size, offset = (int(field, 0) for field in sections[0])
    if not size or (base | size | offset) % 4 or offset + size > len(binary):
        raise ValueError("Invalid text section extent")

    targets = {name for row in expected.values() for name in row}
    required = targets.union(expected)
    labels = {addr - base: name for addr, name in (stubs or {}).items()}
    if any(0 <= pos < size or pos % 4 for pos in labels):
        raise ValueError("Invalid stub address")
    found = set(labels.values())
    for addr, name in re.findall(r"(?m)^([0-9a-f]+) +[^\n]*?F __TEXT,__text (?:\.hidden )?(\S+)$",
                                 listing):
        if name == "__mh_execute_header":  # Mach header, before the first instruction
            continue
        pos = int(addr, 16) - base
        if not 0 <= pos < size or pos % 4:
            raise ValueError(f"Bad function address for {name}")
        if (name in found or labels.get(pos) in required or
                (name in required and pos in labels)):
            raise ValueError(f"Ambiguous function {name}")
        labels[pos] = name
        if name in required:
            found.add(name)
        if not full and name == GROUP:
            raise ValueError("Unexpected group adapter in mixed64")
    if found != required:
        raise ValueError(f"Missing linked functions: {sorted(required - found)}")

    actual = defaultdict(list)
    owner = None
    text = memoryview(binary)[offset:offset + size]
    for i, (word,) in enumerate(struct.iter_unpack("<I", text)):
        pc = 4 * i
        owner = labels.get(pc, owner)
        if word & 0x7c000000 == 0x14000000:  # B and BL use signed imm26 in words
            delta = ((word & 0x3ffffff) ^ 0x2000000) - 0x2000000
            target = labels.get(pc + 4 * delta)
            if owner in expected and target in forbidden:
                raise ValueError(f"Unexpected fallback in {owner}: {target}")
            if target in targets:
                actual[owner].append(target)
        elif owner in expected and word & 0xfffffc1f in (0xd61f0000, 0xd63f0000):
            raise ValueError(f"Indirect branch in {owner}")
    for name in expected.keys() | actual.keys():
        if actual.get(name) != expected.get(name):
            raise ValueError(f"Unexpected power routing in {name}: {actual.get(name)}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, nargs="?", default=Path("build/ios-draft-benchmark"))
    args = parser.parse_args()
    for name, full in (("DraftBenchmarkHACL", False), ("DraftBenchmarkFullHACL", True)):
        binary = (args.directory / name).read_bytes()
        # Hash, inspect and scan one snapshot, even across a concurrent rebuild.
        listing = subprocess.check_output(["xcrun", "llvm-objdump", "--private-headers", "--syms", "-"],
                                          input=binary)
        check(binary, listing.decode(), full)
        print(f"{name} SHA-256 {sha256(binary).hexdigest()} direct power routes checked")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        raise SystemExit(str(error)) from error
