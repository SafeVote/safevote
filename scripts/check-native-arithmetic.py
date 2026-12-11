#!/usr/bin/env python3
"""Trace ordinary modular exponentiation in an unstripped native CLI or Lean runtime.

Inspect named functions, not just the library list. Static GMP can be absent
from that list. A PLT call identifies an imported symbol, not its provider.
"""

import argparse
import hashlib
import os
from pathlib import Path
import platform
import re
import subprocess
import sys


MAC = ("Darwin", "arm64")
LINUX = ("Linux", "x86_64")
SELECTOR = "lp_safevote_SafeVote_Profile_PublicProof_selectedMember"
MEMBER = "lp_safevote_SafeVote_Profile_member"
NAT = "lean_nat_powmod"
MPZ = "_ZNK4lean3mpz4powmERKS0_S2_"
GMP = "__gmpz_powm"
LABEL = re.compile(r"^([0-9a-f]+) <([^>]+)>:$")
TAIL = re.compile(r"^([0-9a-f]+):\s+(b|jmpq?)\s+(?:0x)?([0-9a-f]+) <([^>]+)>$")
CALL = re.compile(r"^([0-9a-f]+):\s+(bl|(?:addr32\s+)?callq?)\s+(?:0x)?([0-9a-f]+) <([^>]+)>$")


def function(text, host, name, *, tail=False):
    """Read direct calls and, for the public selector, unconditional tail branches."""
    expected = "mach-o arm64" if host == MAC else "elf64-x86-64"
    if re.findall(r"^.*:\s+file format (.+)$", text, re.MULTILINE) != [expected]:
        raise ValueError(f"expected one {expected} image")
    start = None
    active = False
    calls = []
    has_entry = False
    for line in text.splitlines():
        line = line.strip()
        label = LABEL.fullmatch(line)
        if label:
            active = label[2] == name
            if active:
                if start is not None:
                    raise ValueError(f"ambiguous symbol {name}")
                start = int(label[1], 16)
        elif line.startswith("Disassembly of section "):
            active = False
        elif active:
            instruction = re.match(r"^([0-9a-f]+):\s+\S", line)
            if instruction and int(instruction[1], 16) == start:
                has_entry = True
            call = CALL.fullmatch(line) or (tail and TAIL.fullmatch(line))
            if call and (call[2] in ("b", "bl")) == (host == MAC):
                calls.append((int(call[1], 16), int(call[3], 16), call[4]))
    if start is None or not has_entry:
        raise ValueError(f"missing {name} in disassembly (need an unstripped image)")
    return start, calls


def commitment_path(host, disassemble, prefix):
    """Trace the two reconstructed guardian commitments in the linked CLI.

    Each selected native product needs both powers. The selector also
    retains portable alternatives. This checks the native arm's presence.
    """
    profile = prefix + "lp_safevote_SafeVote_Profile_"
    public = profile + "PublicProof_"
    chain = [
        ("SumShares.Scope.challenge", prefix + "lp_safevote_SafeVote_Format2_SumShares_Scope_challenge", 1),
        ("PublicProof.commitments", public + "commitments", 2),
        ("PublicProof.selected", public + "selected", 1),
        ("PublicProof.product", public + "product", 2),
        ("Profile.power", profile + "power", 1),
        (NAT, prefix + NAT, 0),
    ]
    entry = None
    path = []
    for (label, caller, count), (_, target, _) in zip(chain, chain[1:]):
        tail = target == prefix + NAT
        start, calls = function(disassemble(caller), host, caller, tail=tail)
        if entry is not None and start != entry:
            raise ValueError(f"call target does not match {caller}")
        hits = [(site, address) for site, address, name in calls if name == target]
        if (len(hits) != count or len({site for site, _ in hits}) != count or
                len({address for _, address in hits}) != 1):
            raise ValueError(f"expected {count} direct transfers from {label} to {target}")
        entry = hits[0][1]
        sites = ", ".join(f"{site:#x}" for site, _ in hits)
        path.append(f"{label} {'transfer' if tail else 'call'} at {sites}")
    return entry, path


def trace(host, disassemble, *, public_member=False, public_commitments=False):
    if host not in (MAC, LINUX):
        raise ValueError(f"unsupported target {' '.join(host)}")
    prefix = "_" if host == MAC else ""
    gmp = prefix + GMP
    wrapper = prefix + MPZ
    selector = prefix + SELECTOR
    member = prefix + MEMBER
    caller = selector if public_member else prefix + NAT
    entry, path = commitment_path(host, disassemble, prefix) if public_commitments else (None, [])
    while True:
        start, calls = function(disassemble(caller), host, caller, tail=caller == selector)
        if entry is not None and start != entry:
            raise ValueError(f"call target does not match {caller}")
        if caller == gmp:
            return " -> ".join([*path, f"{GMP} at {start:#x} (defined in image)"])
        # Both branches can survive compilation. Follow the native arm through
        # exact entries, without inferring the result of the platform test.
        if caller == selector:
            label, targets = "PublicProof.selectedMember", {member}
        elif caller == member:
            label, targets = "Profile.member", {prefix + NAT}
        elif caller == prefix + NAT:
            label, targets = NAT, {wrapper, gmp}
        else:
            label, targets = "lean::mpz::powm", {gmp}
        if host == LINUX and gmp in targets:
            targets.add(gmp + "@plt")
        matches = [(site, address, name) for site, address, name in calls if name in targets]
        if any(name.startswith(gmp + "_sec") for _, _, name in calls):
            raise ValueError(f"unexpected secure power call in {caller}")
        if len({(address, name) for _, address, name in matches}) != 1:
            raise ValueError(f"missing or ambiguous power path in {caller}")
        site, entry, callee = matches[0]
        operation = "transfer" if caller == selector else "call"
        path.append(f"{label} {operation} at {site:#x}")
        if callee.endswith("@plt"):
            if public_commitments:
                raise ValueError("expected the CLI to contain its GMP implementation")
            return " -> ".join([*path, f"{callee} at {entry:#x} (import, provider unchecked)"])
        caller = callee


def inspect(binary, *, public_member=False, public_commitments=False):
    host = platform.system(), platform.machine()
    path = binary.resolve(strict=True)
    before = path.stat()
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)

    def disassemble(name):
        cmd = (["xcrun", "llvm-objdump", "--disassemble-symbols=" + name] if host == MAC
               else ["objdump", "--disassemble=" + name])
        return subprocess.check_output(
            [*cmd, "--no-show-raw-insn", path], env={**os.environ, "LC_ALL": "C"},
            text=True, timeout=60,
        )

    evidence = trace(host, disassemble, public_member=public_member,
                     public_commitments=public_commitments)
    after = path.stat()
    if not os.path.samestat(before, after) or before.st_ctime_ns != after.st_ctime_ns:
        raise ValueError("binary changed during inspection")
    print(f"{' '.join(host)} {binary} SHA-256 {digest.hexdigest()}")
    print(evidence)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path, nargs="?", default=Path(".lake/build/bin/safevote"))
    roots = parser.add_mutually_exclusive_group()
    roots.add_argument("--public-member", action="store_true",
                       help="start at the compiled public subgroup selector in the SafeVote CLI")
    roots.add_argument("--public-commitments", action="store_true",
                       help="trace both public guardian commitments to in-image GMP in the CLI")
    args = parser.parse_args()
    try:
        inspect(args.binary, public_member=args.public_member,
                public_commitments=args.public_commitments)
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        sys.exit(f"Native arithmetic check failed: {error}")
