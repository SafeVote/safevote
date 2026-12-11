#!/usr/bin/env python3
"""Inspect the opt-in, unstripped macOS arm64 client with the pinned toolchain.

    python3 -IB scripts/check-desktop-draft-routing.py build/native-hacl/libsafevote.dylib

Match direct calls and tail branches in a snapshot of the linked library.
This does not prove reachability, runtime binding, argument values, constant
time, or erasure. The default client must fail this candidate-only check.
"""
import argparse
from hashlib import sha256
from pathlib import Path
import re
import runpy
import struct
import subprocess


arm = runpy.run_path(str(Path(__file__).with_name("check-ios-draft-routing.py")))
PROFILE = arm["PROFILE"]
ORDINARY = arm["ORDINARY"]
POWER, PRODUCT = arm["POWER"], arm["PRODUCT"]


def routes():
    mixed = arm["routes"](False)
    expected = {name: mixed[name] for name in
                (arm["BRANCH"], POWER, PRODUCT, "_safevote_power_bytes", "_power_words", arm["EXP"])}
    # The dylib keeps both boxed variants and the inlined draw sites.
    for suffix in ("", "___boxed", "___redArg", "___redArg___boxed"):
        expected[arm["PROOF"] + "liftedDraw" + suffix] = [POWER, PRODUCT]
    expected[arm["COLUMNS"]] = [POWER, PRODUCT]
    expected["_lp_safevote_SafeVote_Format2_ContestProof_prove"] = [POWER, PRODUCT]
    expected["_Hacl_Bignum4096_mod_exp_consttime"] = ["_exp_consttime_precomp"]

    # Account for every B/BL targeting the runtime's ordinary-power stub.
    for name in ("power", "power___boxed", "member", "signatureOK", "Pratt_Line_ok"):
        expected[PROFILE + name] = [ORDINARY]
    expected[PROFILE + "ratio"] = [ORDINARY] * 2
    expected[PROFILE + "commitments"] = [ORDINARY] * 4
    expected["_lp_safevote_List_all___at___00SafeVote_Profile_Pratt_Line_ok_spec__1"] = [ORDINARY] * 3
    expected["_lp_safevote___private_SafeVote_Profile_Interpolation_0__SafeVote_Profile_"
             "Interpolation_gapInverse___redArg"] = [ORDINARY] * 2
    ed = "_lp_safevote_SafeVote_Sig_Ed25519_decode"
    expected[ed] = expected["__init" + ed + "___closed__3"] = [ORDINARY] * 2
    return expected


def imported_power(binary, listing):
    # The linked Lean runtime lives in another image. Check the stub's
    # actual ADRP/LDR/BR target against the named indirect pointer as well.
    def entry(segment, section, width):
        sections = re.findall(rf"sectname {section}\s+segname {segment}\s+addr (0x\w+)\s+"
                              r"size (0x\w+)\s+offset (\d+)", listing)
        tables = re.findall(rf"Indirect symbols for \({segment},{section}\) \d+ entries\n"
                            r"[^\n]*\n((?:0x[^\n]*\n)+)", listing)
        if len(sections) != 1 or len(tables) != 1:
            raise ValueError(f"Expected one {section} symbol table")
        base, size, offset = (int(field, 0) for field in sections[0])
        rows = re.findall(rf"(?m)^(0x[0-9a-f]+) +\d+ +{ORDINARY}$", tables[0])
        if len(rows) != 1:
            raise ValueError(f"Expected one {ORDINARY} in {section}")
        address = int(rows[0], 16)
        delta = address - base
        if delta % width or not 0 <= delta <= size - width or offset + size > len(binary):
            raise ValueError(f"Invalid {section} address")
        return address, offset + delta

    stub, offset = entry("__TEXT", "__stubs", 12)
    got, _ = entry("__DATA_CONST", "__got", 8)
    adrp, ldr, branch = struct.unpack_from("<III", binary, offset)
    pages = ((adrp >> 29) & 3) | (((adrp >> 5) & 0x7ffff) << 2)
    page = (stub & ~4095) + (((pages ^ 0x100000) - 0x100000) << 12)
    if (adrp & 0x9f00001f != 0x90000010 or ldr & 0xffc003ff != 0xf9400210 or
            branch != 0xd61f0200 or page + ((ldr >> 10) & 4095) * 8 != got):
        raise ValueError("Unexpected ordinary-power stub")
    return stub


def check(binary, listing):
    if (binary[:4] != b"\xcf\xfa\xed\xfe" or
            not re.search(r"(?m)^MH_MAGIC_64 +ARM64 +ALL +\S+ +DYLIB ", listing) or
            not re.search(r"(?m)^ +platform macos$", listing)):
        raise ValueError("Expected a macOS arm64 dylib")
    forbidden = {PROFILE + "power", PROFILE + "power___boxed",
                 "_Hacl_Bignum4096_mod_exp_consttime",
                 "_Hacl_Bignum4096_mod_exp_vartime", "_Hacl_Bignum4096_mod_exp_vartime_precomp",
                 "_unused_power", "_unused_powerProduct", "_unused_power___boxed",
                 "_unused_powerProduct___boxed"}
    arm["check_routes"](binary, listing, routes(), False,
                        stubs={imported_power(binary, listing): ORDINARY}, forbidden=forbidden)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("library", type=Path)
    args = parser.parse_args()
    try:
        data = args.library.read_bytes()
        listing = subprocess.check_output(["xcrun", "llvm-objdump", "--macho", "--syms",
                                           "--private-headers", "--indirect-symbols", "-"],
                                          input=data, timeout=60).decode()
        check(data, listing)
        print(f"{args.library} SHA-256 {sha256(data).hexdigest()} "
              "macOS arm64 scalar and ordinary direct power routes checked")
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        raise SystemExit(str(error)) from error
