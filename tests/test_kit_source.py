"""Exercise Git acquisition and offline extraction in disposable directories."""
import io
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import kit_inventory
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
        self.git("init", "-q", "--object-format=sha1")
        (self.repo / ".gitignore").write_text("build/\n")
        (self.repo / ".gitattributes").write_text("hidden export-ignore\nrun export-subst\n")
        (self.repo / "hidden").write_bytes(b"\x00\xff")
        (self.repo / "run").write_bytes(b"$Format:%H$\n")
        (self.repo / "run").chmod(0o755)
        # Git orders "dir." before "dir/" and "dir0" after it.
        (self.repo / "dir.txt").touch()
        (self.repo / "dir0").touch()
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

    def test_only_tracked_build_inputs_must_match(self):
        kit_source.acquire(self.repo, self.kit)
        built = kit_source.prepare(None, self.kit, self.work)
        shutil.rmtree(self.repo)
        (built / "build").mkdir()
        (built / "build/manifest.json").write_text("generated")
        (built / "dir/node_modules").mkdir()
        (built / "run").chmod(0o700)  # Git tracks the owner execute bit.
        with patch("subprocess.Popen", side_effect=AssertionError("unexpected subprocess")):
            self.assertEqual(kit_source.verify(None, self.kit, built=built), self.commit)
        for name, change in (
            ("hidden", lambda p: p.write_bytes(b"\x01\xff")),  # unchanged length
            ("hidden", lambda p: p.chmod(0o755)),
            ("run", lambda p: p.chmod(0o644)),
            ("run", lambda p: p.unlink()),
            ("run", lambda p: (p.unlink(), p.symlink_to(built / "copy"))),
            ("hidden", lambda p: (p.unlink(), os.mkfifo(p))),
            ("dir/link", lambda p: (p.unlink(), p.symlink_to(".././run"))),
            ("dir/link", lambda p: (p.unlink(), p.write_text("../run"))),
            ("dir", lambda p: (p.rename(built / "moved"), p.symlink_to("moved"))),
        ):
            with self.subTest(path=name):
                shutil.rmtree(built)
                kit_source.prepare(None, self.kit, self.work)
                shutil.copy2(built / "run", built / "copy")
                change(built / name)
                with self.assertRaisesRegex(ValueError, "tracked build input"):
                    kit_source.verify(None, self.kit, built=built)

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

    def refused(self, reason="."):
        with self.assertRaisesRegex(ValueError, reason):
            kit_source.verify(self.repo, self.kit)
        with self.assertRaisesRegex(ValueError, reason):
            kit_source.prepare(self.repo, self.kit, self.work)
        self.assertFalse((self.work / "source").exists())

    def reissued_inventory(self, reason):
        (self.kit / "inventory.json").unlink(missing_ok=True)
        digest = kit_inventory.write(self.kit, self.commit)
        self.assertEqual(kit_inventory.verify(self.kit, digest), self.commit)
        with patch("subprocess.Popen", side_effect=AssertionError("unexpected subprocess")):
            self.refused(reason)

    def check_binding(self):
        self.assertEqual(kit_source.acquire(self.repo, self.kit), self.commit)
        body = self.source / "commit.raw"
        raw = self.git("cat-file", "commit", self.commit)
        self.assertEqual(body.read_bytes(), raw)
        body.unlink()
        self.reissued_inventory("regular source kit files")
        body.write_bytes(raw + b"extra")
        self.reissued_inventory("Source commit object mismatch")
        body.write_bytes(raw)

        original = self.tar.read_bytes()
        for change in ("bytes", "mode", "path", "symlink", "omit"):
            with self.subTest(change=change):
                with tarfile.open(fileobj=io.BytesIO(original), mode="r:") as src, \
                        tarfile.open(self.tar, "w:", pax_headers={"comment": self.commit}) as out:
                    for member in src:
                        data = src.extractfile(member).read() if member.isreg() else b""
                        if member.name == "hidden":
                            if change == "bytes":
                                data = b"\x01\xff"
                            elif change == "mode":
                                member.mode = 0o755
                            elif change == "path":
                                member.name = "moved"
                            elif change == "omit":
                                continue
                        if member.name == "dir/link" and change == "symlink":
                            member.linkname = "../hidden"
                        out.addfile(member, io.BytesIO(data))
                self.reissued_inventory("Source Git tree mismatch")

    def test_sha1_binding(self):
        self.assertEqual(len(self.commit), 40)
        self.check_binding()

    def test_sha256_binding(self):
        other = self.base / "sha256"
        shutil.copytree(self.repo, other, symlinks=True, ignore=shutil.ignore_patterns(".git"))
        self.repo = other
        self.git("init", "-q", "--object-format=sha256")
        self.commit = self.save()
        self.assertEqual(len(self.commit), 64)
        self.check_binding()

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
        kit_source.acquire(self.repo, self.kit)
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
                        if member.issym():
                            member.mode = 0o777
                        if member.isreg():
                            member.size = 1
                        tar.addfile(member, io.BytesIO(b"x"))
                self.refused("Unsafe source|Duplicate source|file used as a directory|Unexpected source member")
                self.assertFalse(outside.exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
