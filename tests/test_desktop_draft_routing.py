"""Host-independent controls for the arm64 desktop library checker."""
from pathlib import Path
import runpy
import struct
import unittest

driver = runpy.run_path(str(Path(__file__).resolve().parents[1] /
                            "scripts/check-desktop-draft-routing.py"))
check = driver["check"]
arm = driver["arm"]


def sample(change=None):
    routes = driver["routes"]()
    ordinary = arm["ORDINARY"]
    names = sorted((set(routes).union(*routes.values()) | {"_unused_power"}) - {ordinary})
    if change:
        change(routes)
    starts = {name: i * 32 for i, name in enumerate(names)}
    addresses = {name: start + 0x1000 for name, start in starts.items()}
    addresses[ordinary] = 0x2000
    text = bytearray(32 * len(names))
    labels = []
    for name, start in starts.items():
        labels.append(f"{addresses[name]:016x} l     F __TEXT,__text .hidden {name}")
        for i, target in enumerate(routes.get(name, [])):
            pc = start + 4 * i
            words = (addresses[target] - (0x1000 + pc)) // 4
            struct.pack_into("<I", text, pc, 0x94000000 | (words & 0x3ffffff))
    # ADRP x16, next page. LDR x16, [x16]. BR x16.
    stub = struct.pack("<III", 0xb0000010, 0xf9400210, 0xd61f0200)
    listing = f"""MH_MAGIC_64 ARM64 ALL 0x00 DYLIB 17 1608
  platform macos
  sectname __text segname __TEXT addr 0x1000 size {len(text):#x} offset 4
  sectname __stubs segname __TEXT addr 0x2000 size 0xc offset {4 + len(text)}
  sectname __got segname __DATA_CONST addr 0x3000 size 0x8 offset {16 + len(text)}
Indirect symbols for (__TEXT,__stubs) 1 entries
address index name
0x2000 1 _lean_nat_powmod
Indirect symbols for (__DATA_CONST,__got) 1 entries
address index name
0x3000 1 _lean_nat_powmod
"""
    return b"\xcf\xfa\xed\xfe" + text + stub + bytes(8), listing + "\n".join(labels)


class DesktopRoutingTests(unittest.TestCase):
    def test_direct_sites(self):
        check(*sample())
        for name, targets in (
            (arm["COLUMNS"], [arm["PRODUCT"]]),
            (arm["BRANCH"], [arm["PRODUCT"], arm["ORDINARY"]]),
            (arm["POWER"], ["_safevote_power_bytes", "_unused_power"]),
            (arm["PROFILE"] + "power", [arm["POWER"]]),
            ("_power_words", [arm["ORDINARY"]]),
        ):
            with self.subTest(name=name), self.assertRaises(ValueError):
                check(*sample(lambda r: r.update({name: targets})))

    def test_wrong_stub_or_image(self):
        data, listing = sample()
        for altered in (listing.replace("macos", "iossimulator"),
                        listing.replace("0x3000 1", "0x3008 1"),
                        listing.replace("0x2000 1", "0x2004 1"),
                        listing.replace("_lean_nat_powmod", "_other", 1)):
            with self.assertRaises(ValueError):
                check(data, altered)
        for offset in (-20, -16, -12):
            damaged = bytearray(data)
            damaged[offset] ^= 1
            with self.assertRaisesRegex(ValueError, "stub"):
                check(damaged, listing)


if __name__ == "__main__":
    unittest.main()
