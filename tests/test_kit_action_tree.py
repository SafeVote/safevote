"""Compare restored action trees with Git and exercise rejected filesystem entries."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from kit_action_tree import tree_id


class ActionTreeTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.root = self.base / "action"
        self.root.mkdir()
        self.git_dir = self.base / "scratch.git"
        subprocess.run(["git", "init", "-q", "--bare", "--object-format=sha1", str(self.git_dir)],
                       check=True)

    def git_tree(self):
        git = ["git", "--git-dir", str(self.git_dir), "--work-tree", str(self.root),
               "-c", "core.filemode=true", "-c", "core.autocrlf=false",
               "-c", "core.excludesFile=/dev/null"]
        subprocess.run([*git, "add", "-f", "--all", "--", "."], cwd=self.root, check=True)
        return subprocess.check_output([*git, "write-tree"], cwd=self.root).decode("ascii").strip()

    def test_git_tree_order_and_normalized_file_modes(self):
        self.assertEqual(tree_id(self.root), self.git_tree())
        # Git compares a directory as though '/' followed its name:
        # 'dir.' < 'dir/' < 'dir0', irrespective of directory insertion order.
        (self.root / "dir0").write_bytes(b"\x00\xff")
        (self.root / "dir").mkdir()
        nested = self.root / "dir" / "a file"
        nested.write_bytes(b"content\n")
        (self.root / "dir.").touch()
        (self.root / ".workflows").mkdir()
        (self.root / ".workflows" / "config").write_bytes(b"checks")
        nested.chmod(0o644)
        regular = tree_id(self.root)
        self.assertEqual(regular, self.git_tree())

        nested.chmod(0o654)  # Only an owner-execute bit makes a Git executable.
        self.assertEqual(tree_id(self.root), regular)
        self.assertEqual(regular, self.git_tree())

        nested.chmod(0o700)
        executable = tree_id(self.root)
        self.assertNotEqual(regular, executable)
        self.assertEqual(executable, self.git_tree())
        nested.write_bytes(b"changed\n")
        self.assertNotEqual(tree_id(self.root), executable)
        self.assertEqual(tree_id(self.root), self.git_tree())

    def test_reject_links_and_special_files(self):
        file = self.base / "outside"
        file.write_bytes(b"content")
        link = self.root / "link"
        for target in (file, self.base, self.base / "missing"):
            with self.subTest(target=target):
                link.symlink_to(target)
                with self.assertRaisesRegex(ValueError, "Unexpected action tree entry"):
                    tree_id(self.root)
                link.unlink()
        os.mkfifo(self.root / "pipe")
        with self.assertRaisesRegex(ValueError, "Unexpected action tree entry"):
            tree_id(self.root)

    def test_reject_non_directory_root(self):
        link = self.base / "root-link"
        link.symlink_to(self.root)
        file = self.base / "file"
        file.touch()
        for root in (link, file):
            with self.subTest(root=root), self.assertRaisesRegex(ValueError, "directory"):
                tree_id(root)


if __name__ == "__main__":
    unittest.main()
