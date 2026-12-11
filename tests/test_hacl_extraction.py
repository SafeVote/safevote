"""Offline checks of source preparation and the Nix dist.tar.gz comparison."""

import hashlib
import io
from pathlib import Path
import runpy
import tarfile
import tempfile
import unittest
from unittest.mock import patch


check = runpy.run_path(str(Path(__file__).resolve().parents[1] / "wasm/check-hacl-extraction.py"))
PORTABLE = "dist/portable-gcc-compatible/"
PRODUCT = [
    (PORTABLE + "Hacl_Bignum4096_32.c", b"power"),
    (PORTABLE + "internal/Hacl_Bignum.h", b"internal"),
    ("dist/karamel/include/krml/internal/target.h", b"runtime"),
    ("dist/LICENSE.txt", b"notice"),
]


def archive(path, entries, prefix=""):
    with tarfile.open(path, "w:gz") as out:
        for name, data in entries:
            member = tarfile.TarInfo(prefix + name)
            if name.endswith("/"):
                member.type = tarfile.DIRTYPE
                out.addfile(member)
            elif data is None:
                member.type = tarfile.SYMTYPE
                member.linkname = "unrelated"
                out.addfile(member)
            else:
                member.size = len(data)
                member.mode = 0o755 if name == "dist/configure" else 0o644
                out.addfile(member, io.BytesIO(data))
    return path


class Extraction(unittest.TestCase):
    def test_prepare_then_compare(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = archive(root / "source", PRODUCT + [
                ("dist/configure", b"script"), ("flake.lock", b"pins"), ("dist/empty/", b""),
                ("code/bignum/Hacl.Bignum4096_32.fst", b"input")], check["PREFIX"])
            stage = root / "fresh"
            with self.assertRaisesRegex(ValueError, "digest"):
                check["reference"](source, stage)
            self.assertFalse(stage.exists())
            digest = hashlib.sha256(source.read_bytes()).hexdigest()
            with patch.dict(check["build"], HACL_SHA256=digest):
                reference = check["reference"](source, stage)
                with self.assertRaises(FileExistsError):
                    check["reference"](source, stage)
            self.assertEqual((stage / "flake.lock").read_bytes(), b"pins")
            self.assertEqual((stage / "code/bignum/Hacl.Bignum4096_32.fst").read_bytes(), b"input")
            self.assertTrue((stage / "dist/configure").stat().st_mode & 0o100)
            self.assertTrue((stage / "dist/empty").is_dir())
            self.assertTrue((stage / PORTABLE / "internal").is_dir())
            self.assertTrue((stage / "dist/karamel/include/krml/internal").is_dir())
            self.assertFalse(any(path.is_file() for path in (stage / "dist").glob("*/**/*")))
            self.assertEqual(set(reference), dict(PRODUCT).keys())
            entries = list(reversed(PRODUCT)) + [(PORTABLE + "INFO.txt", b"metadata")]
            check["compare_dist"](reference, archive(root / "dist", entries))

    def test_changed_and_ambiguous_products(self):
        expected = {name: hashlib.sha256(data).hexdigest() for name, data in PRODUCT}
        with tempfile.TemporaryDirectory() as directory:
            for name, _ in PRODUCT:
                changed = [(path, b"new" if path == name else data) for path, data in PRODUCT]
                with self.subTest(name=name), self.assertRaisesRegex(ValueError, "changed"):
                    check["compare_dist"](expected, archive(Path(directory) / "dist", changed))
            for reason, entries in [
                ("missing", PRODUCT[1:]),
                ("extra", PRODUCT + [(PORTABLE + "extra.h", b"new")]),
                ("Ambiguous", PRODUCT + [PRODUCT[0]]),
                ("Ambiguous", PRODUCT + [(PORTABLE + "../escaped.h", b"new")]),
                ("regular file", PRODUCT + [(PORTABLE + "link.h", None)]),
            ]:
                with self.subTest(reason=reason), self.assertRaisesRegex(ValueError, reason):
                    check["compare_dist"](expected, archive(Path(directory) / "dist", entries))


if __name__ == "__main__":
    unittest.main()
