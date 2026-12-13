"""Exercise the offline extractor with small, synthetic codeload-style trees."""
import gzip
import hashlib
import io
from pathlib import Path
import stat
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import kit_action_archive as archive


REV = "ab" * 20
PREFIX = f"checkout-{REV}"


def member(name, kind=tarfile.REGTYPE, data=b"", mode=0o664):
    info = tarfile.TarInfo(name)
    info.type = kind
    info.size = len(data)
    info.mode = mode
    if kind in (tarfile.LNKTYPE, tarfile.SYMTYPE):
        info.linkname = "some-target"
    return info, data


def tar_bytes(entries, comment=REV):
    result = io.BytesIO()
    with tarfile.open(fileobj=result, mode="w:", format=tarfile.PAX_FORMAT,
                      pax_headers={"comment": comment}) as tar:
        for info, data in entries:
            tar.addfile(info, io.BytesIO(data))
    return result.getvalue()


class ActionArchiveTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.folder = Path(temporary.name)
        self.source = self.folder / "source.tar.gz"
        self.dest = self.folder / "restored"
        self.good = member(PREFIX + "/action.yml", data=b"runs: {}\n")

    def put(self, data):
        self.source.write_bytes(data)
        return hashlib.sha256(data).hexdigest()

    def check(self, digest, repo="checkout", revision=REV):
        archive.restore(self.source, self.dest, repo, revision, digest)

    def test_canonical_contents_and_modes(self):
        entries = [member(PREFIX, tarfile.DIRTYPE, mode=0o775), self.good,
                   member(PREFIX + "/dist/bin/action", data=b"exec", mode=0o6775),
                   member(PREFIX + "/dist", tarfile.DIRTYPE, mode=0o750)]
        self.check(self.put(gzip.compress(tar_bytes(entries))).upper())
        for name, mode in [("", 0o755), ("dist", 0o755), ("dist/bin", 0o755),
                           ("dist/bin/action", 0o755), ("action.yml", 0o644)]:
            self.assertEqual(stat.S_IMODE((self.dest / name).stat().st_mode), mode)
        self.assertEqual((self.dest / "dist/bin/action").read_bytes(), b"exec")
        self.assertEqual((self.dest / "action.yml").read_bytes(), b"runs: {}\n")
        self.assertEqual(sorted(p.name for p in self.dest.iterdir()), ["action.yml", "dist"])

    def test_pins_checked_first(self):
        digest = self.put(b"data")
        with patch.object(archive.gzip, "GzipFile", side_effect=AssertionError):
            for args in [("0" * 64,), ("",), ("z" * 64,), (digest, "../checkout"),
                         (digest, "checkout", "main")]:
                with self.subTest(args=args), self.assertRaises(ValueError):
                    self.check(*args)
        self.assertFalse(self.dest.exists())

    def test_invalid_tree_leaves_no_destination(self):
        def leaf(name):
            return member(PREFIX + "/" + name)
        cases = [
            [member("/absolute")], [member("some-other-root/a")], [leaf("../escape")],
            [leaf("./a")], [leaf("a//b")], [leaf("a\\b")], [leaf("x.")],
            [leaf("x ")], [leaf("NUL.bin")], [leaf("x:fork")], [leaf("à")],
            [leaf("x"), leaf("x")], [leaf("x"), leaf("x/b")],
            [leaf("x/b"), leaf("x")], [leaf("dist/a"), leaf("Dist/b")],
            [member(PREFIX)], [member(PREFIX + "/d", tarfile.DIRTYPE, b"x")],
        ]
        for kind in [tarfile.LNKTYPE, tarfile.SYMTYPE, tarfile.FIFOTYPE, tarfile.CHRTYPE]:
            cases.append([member(PREFIX + "/special", kind)])
        for entries in cases:
            with self.subTest(entries=[entry[0].name for entry in entries]):
                digest = self.put(gzip.compress(tar_bytes([self.good, *entries])))
                with self.assertRaises(ValueError):
                    self.check(digest)
                self.assertFalse(self.dest.exists())
                self.assertFalse((self.folder / "escape").exists())

    def test_invalid_metadata_or_termination(self):
        raw = tar_bytes([self.good])
        end = tarfile.open(fileobj=io.BytesIO(raw)).getmembers()[-1].offset_data + 512
        for data in [gzip.compress(tar_bytes([self.good], "another revision")),
                     gzip.compress(tar_bytes([])), gzip.compress(raw[:end]),
                     gzip.compress(raw + raw), gzip.compress(raw)[:-4], b"not gzip"]:
            with self.subTest(case=hashlib.sha256(data).hexdigest()[:12]):
                with self.assertRaises(ValueError):
                    self.check(self.put(data))
                self.assertFalse(self.dest.exists())

    def test_resource_limits(self):
        raw = tar_bytes([self.good, member(PREFIX + "/b")])
        compressed = gzip.compress(raw)
        digest = self.put(compressed)
        for limit, value in [("MAX_COMPRESSED", len(compressed) - 1),
                             ("MAX_TAR", len(raw) - 1),
                             ("MAX_FILE", len(self.good[1]) - 1), ("MAX_MEMBERS", 1)]:
            with self.subTest(limit=limit), patch.object(archive, limit, value):
                with self.assertRaises(ValueError):
                    self.check(digest)
                self.assertFalse(self.dest.exists())

    def test_never_replaces_destination_or_follows_link(self):
        digest = self.put(gzip.compress(tar_bytes([self.good])))
        self.dest.mkdir()
        original = self.dest / "original"
        original.write_bytes(b"keep")
        with self.assertRaises(FileExistsError):
            self.check(digest)
        self.assertEqual(original.read_bytes(), b"keep")
        self.dest.rename(self.folder / "original")
        self.dest.symlink_to(self.folder / "original", target_is_directory=True)
        with self.assertRaises(FileExistsError):
            self.check(digest)
        self.assertTrue(self.dest.is_symlink())
        self.assertEqual([p.name for p in self.dest.iterdir()], ["original"])

    def test_write_failure_cleans_only_new_tree(self):
        digest = self.put(gzip.compress(tar_bytes([self.good])))
        with patch.object(archive.shutil, "copyfileobj", side_effect=OSError("disk full")):
            with self.assertRaisesRegex(OSError, "disk full"):
                self.check(digest)
        self.assertFalse(self.dest.exists())
        self.assertTrue(self.source.is_file())


if __name__ == "__main__":
    unittest.main()
