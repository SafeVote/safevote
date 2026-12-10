"""Exercise Git acquisition and offline extraction in disposable directories."""
import io
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import kit_source


class SourceKitTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.repo = self.base / "repo"
        self.kit = self.base / "kit"
        self.work = self.base / "work"
        for path in (self.repo, self.kit, self.work):
            path.mkdir()
        self.source = self.kit / "source"
        self.tar = self.source / "source.tar"
        self.git("init", "-q")
        (self.repo / ".gitignore").write_text("build/\n")
        (self.repo / ".gitattributes").write_text("hidden export-ignore\nrun export-subst\n")
        (self.repo / "hidden").write_bytes(b"\x00\xff")
        (self.repo / "run").write_bytes(b"$Format:%H$\n")
        (self.repo / "run").chmod(0o755)
        (self.repo / "dir").mkdir()
        (self.repo / "dir" / "link").symlink_to("../run")
        self.long = "dir/" + "file " * 22 + "end"
        (self.repo / self.long).write_bytes(b"")
        self.commit = self.save()

    def git(self, *args):
        return subprocess.check_output(
            ["git", "-C", str(self.repo), "-c", "user.name=Source test",
             "-c", "user.email=test@example.org", "-c", "commit.gpgSign=false", *args])

    def save(self):
        self.git("add", "-A")
        self.git("commit", "-qm", "source")
        return self.git("rev-parse", "HEAD").decode().strip()

    def test_deterministic_and_offline(self):
        (self.repo / "build").mkdir()
        (self.repo / "build/cache").write_bytes(b"ignored")
        self.assertEqual(kit_source.acquire(self.repo, self.kit), self.commit)
        self.assertEqual((self.source / "commit").read_bytes(), (self.commit + "\n").encode())
        second = self.base / "second"
        second.mkdir()
        (self.repo / "run").touch()
        self.git("config", "tar.umask", "0077")
        kit_source.acquire(self.repo, second)
        self.assertEqual(self.tar.read_bytes(), (second / "source/source.tar").read_bytes())

        absent = self.base / "no-checkout"
        with patch("subprocess.Popen", side_effect=AssertionError("unexpected subprocess")):
            self.assertEqual(kit_source.verify(absent, self.kit), self.commit)
            tree = kit_source.prepare(absent, self.kit, self.work)
        self.assertEqual(tree, self.work / "source")
        self.assertEqual({str(p.relative_to(tree)) for p in tree.rglob("*") if not p.is_dir()},
                         set(self.git("ls-files", "-z").decode().split("\0")[:-1]))
        self.assertEqual((tree / "hidden").read_bytes(), b"\x00\xff")
        self.assertEqual((tree / "run").read_bytes(), b"$Format:%H$\n")
        self.assertEqual((tree / "run").stat().st_mode & 0o777, 0o755)
        self.assertEqual((tree / "hidden").stat().st_mode & 0o777, 0o644)
        self.assertTrue((tree / "dir/link").is_symlink())
        self.assertEqual((tree / "dir/link").resolve(), (tree / "run").resolve())
        with self.assertRaises(FileExistsError):
            kit_source.prepare(absent, self.kit, self.work)
        with self.assertRaises(FileExistsError):
            kit_source.acquire(self.repo, self.kit)

    def test_dirty_checkout(self):
        self.git("config", "status.showUntrackedFiles", "no")
        extra = self.repo / "dir/untracked"
        extra.touch()
        with self.assertRaisesRegex(ValueError, "dirty"):
            kit_source.acquire(self.repo, self.kit)
        extra.unlink()
        (self.repo / "run").write_text("changed")
        with self.assertRaisesRegex(ValueError, "dirty"):
            kit_source.acquire(self.repo, self.kit)
        self.git("add", "run")
        with self.assertRaisesRegex(ValueError, "dirty"):
            kit_source.acquire(self.repo, self.kit)
        self.assertFalse(self.source.exists())

    def test_submodule(self):
        (self.repo / "module").mkdir()
        self.git("update-index", "--add", "--cacheinfo", "160000", self.commit, "module")
        self.git("commit", "-qm", "gitlink")
        with self.assertRaisesRegex(ValueError, "submodule"):
            kit_source.acquire(self.repo, self.kit)
        self.assertFalse(self.source.exists())

    def test_unsafe_tracked_link(self):
        (self.repo / "escape").symlink_to("../outside")
        self.save()
        with self.assertRaisesRegex(ValueError, "symlink"):
            kit_source.acquire(self.repo, self.kit)
        self.assertFalse(self.source.exists())

    def refused(self):
        with self.assertRaises(ValueError):
            kit_source.verify(self.repo, self.kit)
        with self.assertRaises(ValueError):
            kit_source.prepare(self.repo, self.kit, self.work)
        self.assertFalse((self.work / "source").exists())

    def test_commit_and_archive_must_agree(self):
        kit_source.acquire(self.repo, self.kit)
        marker = self.source / "commit"
        for bad in (b"not-a-commit\n", b"a" * 64 + b"\n", b"0" * 40 + b"\n"):
            marker.write_bytes(bad)
            self.refused()
        marker.write_bytes((self.commit + "\n").encode())
        archive = self.tar.read_bytes()
        for bad in (b"not a tar", archive[:2048], archive + b"unexpected"):
            self.tar.write_bytes(bad)
            self.refused()

    def test_refuse_unsafe_members_before_writing(self):
        self.source.mkdir()
        (self.source / "commit").write_bytes((self.commit + "\n").encode())
        outside = self.work / "outside"
        for entries in [
            [("../outside",)], [(str(outside),)], [("dir/../../outside",)],
            [("a\\b",)], [("dir//file",)], [("./file",)], [(".git/config",)],
            [("a",), ("a",)], [("a",), ("A",)], [("file/child",), ("file",)],
            [("link", tarfile.SYMTYPE, "../outside")],
            [("link", tarfile.SYMTYPE, str(outside))],
            [("link", tarfile.SYMTYPE, "missing")],
            [("link", tarfile.SYMTYPE, "safe"), ("link/child",)],
            [("link", tarfile.LNKTYPE, "safe")], [("pipe", tarfile.FIFOTYPE)],
            [("block", tarfile.BLKTYPE)], [("char", tarfile.CHRTYPE)],
        ]:
            with self.subTest(entries=entries):
                with tarfile.open(self.tar, "w:", pax_headers={"comment": self.commit}) as tar:
                    for entry in [("safe",), *entries]:
                        member = tarfile.TarInfo(entry[0])
                        if len(entry) > 1:
                            member.type = entry[1]
                        if len(entry) > 2:
                            member.linkname = entry[2]
                        if member.isreg():
                            member.size = 1
                        tar.addfile(member, io.BytesIO(b"x"))
                self.refused()
                self.assertFalse(outside.exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
