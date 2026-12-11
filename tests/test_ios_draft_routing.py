"""Portable controls for the arm64 routing check. No Xcode or simulator needed."""
from pathlib import Path
import runpy
import struct
import unittest


driver = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/check-ios-draft-routing.py"))
check = driver["check"]


def sample(full=True, change=None):
    # One slot per symbol. Exercise forward BL and backward tail B instructions
    # at a nonzero section offset. Changes affect only the candidate binary.
    calls = driver["routes"](full)
    names = sorted(set(calls).union(*calls.values()))
    if change:
        change(calls)
    addresses = {name: i * 32 for i, name in enumerate(names)}
    code = bytearray(32 * len(names))
    symbols = []
    for name, start in addresses.items():
        symbols.append(f"{0x1000 + start:016x} g     F __TEXT,__text {name}")
        for j, target in enumerate(calls.get(name, [])):
            pc = start + 4 * j
            delta = (addresses[target] - pc) // 4
            op = 0x94000000 if delta > 0 else 0x14000000
            struct.pack_into("<I", code, pc, op | (delta & 0x3ffffff))
    listing = f"""<stdin>: file format mach-o arm64
MH_MAGIC_64 ARM64 ALL 0x00 EXECUTE 28 4064
  platform iossimulator
  sectname __text
  segname __TEXT
  addr 0x1000
  size {len(code):#x}
  offset 4
"""
    return b"head" + code, listing + "\n".join(symbols)


class RoutingTests(unittest.TestCase):
    def test_variants(self):
        for full in (False, True):
            binary, listing = sample(full)
            check(binary, listing, full)
            with self.assertRaises(ValueError):
                check(binary, listing, not full)

    def test_wrong_provider_or_site(self):
        ordinary = driver["ORDINARY"]
        for name, replacement in (
            (driver["DRAW"], [driver["PRODUCT"], driver["PRODUCT"]]),
            (driver["BRANCH"], [driver["PRODUCT"]]),
            (driver["POWER"], [ordinary]),
            ("_power_words", [ordinary]),
            ("_power_words", [driver["EXP"]]),
            (driver["PRODUCT"], driver["routes"](True)[driver["PRODUCT"]][:-1]),
            (driver["PROFILE"] + "member", [ordinary]),
            (driver["GROUP"], [driver["EXP"], driver["EXP"]]),
            (ordinary, [driver["EXP"]]),
            ("_exp_consttime_precomp", [ordinary]),
        ):
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, "routing"):
                check(*sample(change=lambda calls: calls.update({name: replacement})), True)

    def test_indirect_branch(self):
        binary, listing = sample()
        row = next(line for line in listing.splitlines() if line.endswith(" " + driver["POWER"]))
        start = int(row.split()[0], 16) - 0x1000 + 4
        # An extra indirect call after the expected direct site must fail too.
        altered = bytearray(binary)
        struct.pack_into("<I", altered, start + 4, 0xd63f0000)  # BLR x0
        with self.assertRaisesRegex(ValueError, "Indirect branch"):
            check(altered, listing, True)

    def test_broken_image(self):
        binary, listing = sample()
        for bad in (listing.replace("iossimulator", "ios"),
                    listing.replace(driver["PRODUCT"], "_missing"),
                    listing + "\n" + listing.splitlines()[-1]):
            with self.assertRaises(ValueError):
                check(binary, bad, True)
        with self.assertRaisesRegex(ValueError, "extent"):
            check(binary[:-1], listing, True)


if __name__ == "__main__":
    unittest.main()
