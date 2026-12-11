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
NAT = "lean_nat_powmod"
MPZ = "_ZNK4lean3mpz4powmERKS0_S2_"
GMP = "__gmpz_powm"
LABEL = re.compile(r"^([0-9a-f]+) <([^>]+)>:$")
CALL = re.compile(r"^([0-9a-f]+):\s+(bl|(?:addr32\s+)?callq?)\s+(?:0x)?([0-9a-f]+) <([^>]+)>$")


def function(text, host, name):
    """Read direct calls only inside the exact function, with raw bytes disabled."""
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
            call = CALL.fullmatch(line)
            if call and (call[2] == "bl") == (host == MAC):
                calls.append((int(call[1], 16), int(call[3], 16), call[4]))
    if start is None or not has_entry:
        raise ValueError(f"missing {name} in disassembly (need an unstripped image)")
    return start, calls


def trace(host, disassemble):
    if host not in (MAC, LINUX):
        raise ValueError(f"unsupported target {' '.join(host)}")
    prefix = "_" if host == MAC else ""
    gmp = prefix + GMP
    wrapper = prefix + MPZ
    caller = prefix + NAT
    entry = None
    path = []
    while True:
        start, calls = function(disassemble(caller), host, caller)
        if entry is not None and start != entry:
            raise ValueError(f"call target does not match {caller}")
        if caller == gmp:
            return " -> ".join([*path, f"{GMP} at {start:#x} (defined in image)"])
        targets = {gmp}
        if caller == prefix + NAT:
            targets.add(wrapper)
        if host == LINUX:
            targets.add(gmp + "@plt")
        matches = [(site, address, name) for site, address, name in calls if name in targets]
        if any(name.startswith(gmp + "_sec") for _, _, name in calls):
            raise ValueError(f"unexpected secure power call in {caller}")
        if len({(address, name) for _, address, name in matches}) != 1:
            raise ValueError(f"missing or ambiguous ordinary power call in {caller}")
        site, entry, callee = matches[0]
        label = NAT if caller == prefix + NAT else "lean::mpz::powm"
        path.append(f"{label} call at {site:#x}")
        if callee.endswith("@plt"):
            return " -> ".join([*path, f"{callee} at {entry:#x} (import, provider unchecked)"])
        caller = callee


def inspect(binary):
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

    evidence = trace(host, disassemble)
    after = path.stat()
    if not os.path.samestat(before, after) or before.st_ctime_ns != after.st_ctime_ns:
        raise ValueError("binary changed during inspection")
    print(f"{' '.join(host)} {binary} SHA-256 {digest.hexdigest()}")
    print(evidence)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path, nargs="?", default=Path(".lake/build/bin/safevote"))
    try:
        inspect(parser.parse_args().binary)
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        sys.exit(f"Native arithmetic check failed: {error}")
