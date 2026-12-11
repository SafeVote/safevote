#!/usr/bin/env python3
"""Check Linux x86-64 desktop candidate direct calls and tail jumps with GNU objdump.

    python3 -IB scripts/check-linux-draft-routing.py build/native-hacl/libsafevote.so

Check the ordinary power import and the GMP route in the sibling runtime
separately. This does not establish dynamic binding, execution of every
branch, argument widths, timing safety or erasure.
"""
import argparse
from collections import defaultdict
from hashlib import sha256
import os
from pathlib import Path
import re
import runpy
import subprocess

desktop = runpy.run_path(str(Path(__file__).with_name("check-desktop-draft-routing.py")))
native = runpy.run_path(str(Path(__file__).with_name("check-native-arithmetic.py")))
NAT = native["NAT"]
STUB = NAT + "@plt"
PROFILE = desktop["PROFILE"][1:]
LABEL = native["LABEL"]
TRANSFER = re.compile(r"^([0-9a-f]+):\s+(?:addr32\s+)?(call|jmp)q?\s+(.+)$")
DIRECT = re.compile(r"([0-9a-f]+) <([^>]+)>")


def routes():
    # Same private routes as arm64, without Mach-O's leading '_'. The
    # Linux compiler emits just one ordinary power site in each of these four.
    expected = {name[1:]: [STUB if t[1:] == NAT else t[1:] for t in targets]
                for name, targets in desktop["routes"]().items()}
    for name in (PROFILE + "ratio", "lp_safevote_SafeVote_Sig_Ed25519_decode",
                 "lp_safevote_List_all___at___00SafeVote_Profile_Pratt_Line_ok_spec__1",
                 "lp_safevote___private_SafeVote_Profile_Interpolation_0__SafeVote_Profile_"
                 "Interpolation_gapInverse___redArg"):
        expected[name] = [STUB]
    return expected


def import_slot(headers):
    if (re.findall(r"(?m)^\s*SONAME\s+(\S+)", headers) != ["libsafevote.so"] or
            re.findall(r"(?m)^\s*NEEDED\s+(\S+)", headers).count("libleanshared.so") != 1 or
            not re.search(rf"(?m)^0+\s+DF \*UND\*\s+0+\s+Base\s+{NAT}$", headers)):
        raise ValueError("Expected the desktop library with the ordinary Lean power import")
    slots = re.findall(rf"(?m)^([0-9a-f]+)\s+R_X86_64_JUMP_SLOT\s+{NAT}(?:@Base)?$", headers)
    if len(slots) != 1:
        raise ValueError("Missing or ambiguous power relocation")
    return int(slots[0], 16)


def check(headers, text):
    if re.findall(r"(?m)^.*:\s+file format (.+)$", text) != ["elf64-x86-64"]:
        raise ValueError("Expected one x86-64 ELF image")
    slot = import_slot(headers)
    expected = routes()
    targets = set().union(*expected.values())
    required = targets | expected.keys()
    forbidden = {PROFILE + "power", PROFILE + "power___boxed", NAT,
                 "Hacl_Bignum4096_mod_exp_consttime", "Hacl_Bignum4096_mod_exp_vartime",
                 "Hacl_Bignum4096_mod_exp_vartime_precomp", "exp_vartime_precomp",
                 "unused_power", "unused_powerProduct", "unused_power___boxed",
                 "unused_powerProduct___boxed"}
    entries = {}
    calls = defaultdict(list)
    section = owner = None
    stub = False
    for raw in text.splitlines():
        line = raw.strip()
        if line.startswith("Disassembly of section "):
            section, owner = line.split()[-1].rstrip(":"), None
            continue
        label = LABEL.fullmatch(line)
        if label:
            owner = label[2]
            if owner.split("@")[0] == "sv_hacl_powmod" or owner == NAT:
                raise ValueError(f"Unexpected local power implementation {owner}")
            if owner in required:
                if owner in entries or section != (".plt" if owner == STUB else ".text"):
                    raise ValueError(f"Ambiguous or misplaced entry {owner}")
                entries[owner] = int(label[1], 16)
            continue
        branch = TRANSFER.fullmatch(line)
        if not branch:
            continue
        if owner == STUB:
            # LLD's six-byte jmp *disp32(%rip) must point at this JUMP_SLOT.
            if int(branch[1], 16) == entries[STUB]:
                jump = re.fullmatch(r"\*0x([0-9a-f]+)\(%rip\)\s+#.*", branch[3])
                if (not jump or branch[2] != "jmp" or
                        entries[STUB] + 6 + int(jump[1], 16) != slot):
                    raise ValueError("Unexpected power stub")
                stub = True
            continue
        direct = DIRECT.fullmatch(branch[3])
        if not direct:
            if owner in expected:
                raise ValueError(f"Indirect or unrecognized transfer in {owner}")
            continue
        target = direct[2]
        if target in targets:
            calls[owner].append((target, int(direct[1], 16)))
        elif owner in expected and target.split("@")[0] in forbidden:
            raise ValueError(f"Unexpected power fallback in {owner}")
    if not stub or required != entries.keys() or len(set(entries.values())) != len(required):
        raise ValueError(f"Missing or ambiguous power entries: {sorted(required - entries.keys())}")
    for name in expected.keys() | calls.keys():
        if calls[name] != [(target, entries[target]) for target in expected.get(name, ())]:
            raise ValueError(f"Unexpected power routing in {name}: {calls[name]}")


def digest(path):
    result = sha256()
    with path.open("rb") as src:
        for data in iter(lambda: src.read(1024 * 1024), b""):
            result.update(data)
    return result.hexdigest()


def inspect(path):
    runtime = path.with_name("libleanshared.so")
    files = [path, runtime]
    before = [item.stat() for item in files]
    digests = [digest(item) for item in files]

    def dump(file, *options):
        return subprocess.check_output(
            ["objdump", "--no-show-raw-insn", *options, file], text=True,
            env={**os.environ, "LC_ALL": "C"}, timeout=60)

    check(dump(path, "-pTR"), dump(path, "-d"))
    trace = native["trace"](native["LINUX"], lambda name: dump(runtime, "--disassemble=" + name))
    for item, old in zip(files, before):
        new = item.stat()
        if not os.path.samestat(old, new) or old.st_ctime_ns != new.st_ctime_ns:
            raise ValueError(f"{item} changed during inspection")
    for item, value in zip(files, digests):
        print(f"Linux x86-64 {item} SHA-256 {value}")
    print(f"Private scalar routes checked, public import {STUB} and sibling runtime {trace}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path, nargs="?", default=Path("build/native-hacl/libsafevote.so"))
    try:
        inspect(parser.parse_args().binary)
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        raise SystemExit(f"Linux arithmetic check failed: {error}") from error
