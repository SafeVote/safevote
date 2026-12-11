"""Draft arithmetic dispatch and interruption-safe reactor map selection."""

import hashlib
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch


build = runpy.run_path(str(Path(__file__).resolve().parents[1] / "wasm/build.py"))
install = build["install"]


class LinkMapTests(unittest.TestCase):
    def test_public_exports_without_node(self):
        header = b"\0asm\x01\0\0\0"
        entries = [bytes([len(name)]) + name + bytes([kind, i])
                   for i, (name, kind) in enumerate([
                       (b"memory", 2), (b"start", 0), (b"_initialize", 0),
                       (b"free", 0), (b"malloc", 0), (b"check", 0)])]

        def section(rows, extra=b""):
            data = bytes([len(rows)]) + b"".join(rows) + extra
            return bytes([7, len(data)]) + data

        good = section(entries)
        check = build["check_public_exports"]
        with patch("subprocess.run", side_effect=AssertionError("external program")):
            check(header + b"\x01\x01\x00" + good, ["check"])
        for bad in [b"", good[:-1], good + good, section(entries, b"\0"),
                    section(entries[:-1]), section(entries + [b"\x05probe\0\x06"]),
                    section(entries[:-1] + [entries[1]]),
                    good.replace(b"check\0", b"check\x02"),
                    good.replace(b"check", b"probe")]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                check(header + bad, ["check"])

    def test_retained_draft_map(self):
        checker = Path(__file__).resolve().parents[1] / "wasm/check-draft-routing.py"
        read_map = runpy.run_path(str(checker))["read_map"]
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "draft.wasm"
            link_map = Path(tmp) / "reactor.map"
            target.write_bytes(b"first")
            raw = b" - 1d 5 /tmp/a.o:(caller)\n"
            link_map.write_bytes(raw)
            build["bind_draft_map"](target, link_map)
            bound = link_map.read_bytes()
            digest = hashlib.sha256(b"first").hexdigest()
            self.assertEqual(target.read_bytes(), b"first")
            self.assertEqual(read_map(link_map, digest), raw.decode())
            # Body sizes and offsets still agree after either substitution.
            with self.assertRaisesRegex(ValueError, "map binding"):
                read_map(link_map, hashlib.sha256(b"other").hexdigest())
            for bad in (raw, bound.replace(b"caller", b"callee"), bound[:-1], bound + raw):
                link_map.write_bytes(bad)
                with self.assertRaisesRegex(ValueError, "map binding"):
                    read_map(link_map, digest)

    def test_draft_calls(self):
        prefix = "lp_safevote___private_SafeVote_Format2_"
        draw = prefix + "ContestProof_0__SafeVote_Format2_ContestProof_liftedDraw___redArg"
        branch = prefix + "ProofAssembly_0__SafeVote_Format2_ContestProof_encodeBranch"
        profile = "lp_safevote_SafeVote_Profile_"
        power = profile + "Scalar256_power"
        product = power + "Product"
        point = profile + "point"
        compiled = {build["IR"] / "SafeVote/Format2" / f"{module}.c": Path(f"{module}.o")
                    for module in ("ContestProof", "ProofAssembly")}

        def disassembly(caller, *targets):
            return f"0000014e <{caller}>:\n" + "".join(
                f"  {i:08x}:  R_WASM_FUNCTION_INDEX_LEB\t{name}+0\n"
                for i, name in enumerate(targets))

        def check(second, live=True):
            # Both wrappers remain live if just one commitment regresses.
            symbols = {draw, "__wrap_" + power, "__wrap_" + product}
            if live:
                symbols.add(branch)
            output = [disassembly(draw, power, profile + "Scalar256_ofMark___redArg", product),
                      disassembly(branch, product, point, "lean_dec_ref_cold", second, point)]
            with patch("subprocess.check_output", side_effect=output):
                build["check_draft_calls"](Path("sdk"), compiled, symbols, (power, product))

        check(product)
        for fallback in (profile + "power", "lean_nat_powmod", power):
            with self.subTest(fallback=fallback), self.assertRaisesRegex(SystemExit, "encodeBranch"):
                check(fallback)
        with self.assertRaisesRegex(SystemExit, "Missing live draft caller"):
            check(product, live=False)

    @patch("builtins.print")
    def test_rebuild(self, _output):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            build = root / "wasm"
            build.mkdir()
            maps = root / "wasm-maps"
            source = root / "draft.wasm"
            artifact = build / source.name
            link_map = root / "reactor.map"

            def current_map():
                digest = hashlib.sha256(artifact.read_bytes()).hexdigest()
                return maps / f"{artifact.name}.{digest}.map"

            source.write_bytes(b"first")
            install(build, source)
            self.assertFalse(maps.exists())

            source.write_bytes(b"second")
            link_map.write_bytes(b"second map")
            install(build, source, link_map)
            self.assertEqual(current_map().read_bytes(), b"second map")
            self.assertEqual(list(build.iterdir()), [artifact])

            # Interrupt after publishing the new map but before installing its module.
            replace = Path.replace

            def interrupt(path, dest):
                if path == source:
                    raise InterruptedError
                return replace(path, dest)

            source.write_bytes(b"third")
            link_map.write_bytes(b"third map")
            with patch.object(Path, "replace", interrupt), self.assertRaises(InterruptedError):
                install(build, source, link_map)
            self.assertFalse(link_map.exists())
            self.assertEqual(artifact.read_bytes(), b"second")
            self.assertEqual(current_map().read_bytes(), b"second map")

            source.write_bytes(b"fourth")
            install(build, source)
            self.assertFalse(current_map().exists())


if __name__ == "__main__":
    unittest.main()
