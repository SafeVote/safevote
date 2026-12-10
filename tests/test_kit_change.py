"""Reconstruct change requests using only disposable repositories and public inputs."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "kit_change.py"
DETAILS = dict(rationale="Check the approved history", requirements=["history continuity"],
               risk="A stale checkpoint can hide rollback", compatibility="No wire or storage change",
               tests=["Replay passed"], recovery="Restore the prior build and check the retained head")


def canonical(value):
    return (json.dumps(value, separators=(",", ":"), sort_keys=True) + "\n").encode("ascii")


class ChangeTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.repo = self.root / "candidate"
        self.details = self.root / "review.json"
        self.record = self.root / "request.json"
        self.details.write_text(json.dumps(DETAILS))

    def git(self, *args):
        return subprocess.check_output(
            ["git", "-C", str(self.repo), "-c", "user.name=Synthetic",
             "-c", "user.email=test@example.invalid", "-c", "commit.gpgSign=false", *args]
        ).decode().strip()

    def commit(self, message):
        self.git("add", "-A")
        self.git("commit", "-qm", message, "--allow-empty")
        return self.git("rev-parse", "HEAD")

    def fixture(self, algorithm="sha1"):
        self.repo.mkdir()
        self.git("init", "-q", "--object-format=" + algorithm)
        self.git("config", "core.filemode", "true")
        (self.repo / "SafeVote/Format2").mkdir(parents=True)
        (self.repo / "SafeVote/Format2/A.lean").write_text("example : True := trivial\n")
        (self.repo / "executable").touch()
        (self.repo / "binary").write_bytes(b"\0\x82")
        (self.repo / "target").touch()
        self.base = self.commit("baseline")
        (self.repo / "SafeVote/Format2/A.lean").rename(self.repo / "new name\nwith tab\t")
        (self.repo / "executable").chmod(0o755)
        (self.repo / "binary").write_bytes(b"\0\x81")
        (self.repo / "target").unlink()
        (self.repo / "target").symlink_to("binary")
        (self.repo / "package-lock.json").write_text("{}")
        self.candidate = self.commit("candidate")

    def cli(self, command="check", *, base=None, candidate=None, record=None, error=None):
        result = subprocess.run([sys.executable, "-IB", str(SCRIPT), command, base or self.base,
                                 candidate or self.candidate, self.details, record or self.record],
                                cwd=self.repo, capture_output=True, text=True)
        if error is None:
            self.assertEqual(result.returncode, 0, result.stderr)
            return result.stdout.strip()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(error, result.stderr)
        self.assertEqual(result.stdout, "")

    def test_reconstruct_in_another_checkout(self):
        self.fixture()
        digest = self.cli("create")
        raw = self.record.read_bytes()
        doc = json.loads(raw)
        self.assertEqual(raw, canonical(doc))
        self.assertEqual(hashlib.sha256(raw).hexdigest(), digest)
        self.assertEqual(doc["details"], DETAILS)
        for key, oid in [("base", self.base), ("candidate", self.candidate)]:
            self.assertEqual(doc[key], dict(commit=oid, tree=self.git("rev-parse", oid + "^{tree}")))
        changes = doc["changes"]
        self.assertEqual(doc["diff_sha256"], hashlib.sha256(canonical(changes)).hexdigest())
        by_path = {row["path"]: row for row in changes}
        self.assertEqual([row["path"] for row in changes], sorted(by_path))
        self.assertEqual({p: row["status"] for p, row in by_path.items()},
                         {"SafeVote/Format2/A.lean": "D", "new name\nwith tab\t": "A",
                          "binary": "M", "target": "T", "executable": "M", "package-lock.json": "A"})
        old = by_path["SafeVote/Format2/A.lean"]
        self.assertTrue({"cryptography", "proofs", "election-rules"} <= set(old["areas"]))
        self.assertIsNone(old["after"])
        self.assertEqual(old["before"], by_path["new name\nwith tab\t"]["after"])
        self.assertIn("dependencies", by_path["package-lock.json"]["areas"])
        self.assertEqual(by_path["target"]["after"]["mode"], "120000")
        self.assertEqual(by_path["executable"]["before"]["mode"], "100644")
        self.assertEqual(by_path["executable"]["after"]["mode"], "100755")
        self.assertEqual(by_path["binary"]["after"]["oid"], self.git("rev-parse", "HEAD:binary"))

        clone = self.root / "reviewer"
        self.git("clone", "-q", "--local", ".", str(clone))
        self.repo = clone
        self.git("checkout", "-q", "--detach", self.base)
        self.git("config", "diff.renames", "copies")
        self.git("config", "diff.external", "false")
        (clone / "binary").write_text("unrelated local work")
        self.details.write_bytes(canonical(DETAILS))
        self.assertEqual(self.cli(), digest)
        self.cli("create", record=self.root / "other.json", error="HEAD")

    def test_stale_commit_diff_or_details(self):
        self.fixture("sha256")
        self.assertEqual(len(self.candidate), 64)
        self.assertEqual(self.cli("create"), self.cli())
        new = self.commit("same tree with a new commit ID")
        self.cli(candidate=new, error="stale")
        self.cli(base=self.candidate, candidate=self.base, error="stale")
        self.cli(base=self.candidate, error="empty")
        self.cli(candidate="HEAD", error="full lowercase")
        self.cli(candidate=self.candidate[:40], error="exact commit")
        self.cli(base=self.git("rev-parse", "HEAD^{tree}"), error="Git rev-parse")
        raw = self.record.read_bytes()
        doc = json.loads(raw)
        doc["changes"].pop(0)
        doc["diff_sha256"] = hashlib.sha256(canonical(doc["changes"])).hexdigest()
        for edited in (canonical(doc), raw + b"\n"):
            self.record.write_bytes(edited)
            self.cli(error="stale")
        self.record.write_bytes(raw)
        self.details.write_bytes(canonical(dict(DETAILS, tests=["different result"])))
        self.cli(error="stale")

    def test_bad_details(self):
        self.fixture()
        for data in (b"{}", b'{"risk":"a","risk":"b"}', canonical(dict(DETAILS, risk=" ")),
                     canonical(dict(DETAILS, tests=[])), canonical(dict(DETAILS, requirements="one")),
                     canonical(dict(DETAILS, recovery=None)), canonical(dict(DETAILS, extra=True)),
                     b" " * 65537):
            with self.subTest(details=data[:30]):
                self.details.write_bytes(data)
                self.cli("create", error="error:")
                self.assertFalse(self.record.exists())

    def test_dirty_or_existing_output(self):
        self.fixture()
        self.git("config", "status.showUntrackedFiles", "no")
        extra = self.repo / "untracked"
        extra.touch()
        self.cli("create", error="dirty")
        extra.unlink()
        (self.repo / "binary").write_text("changed")
        self.cli("create", error="dirty")
        self.git("add", "binary")
        self.cli("create", error="dirty")
        self.git("restore", "--staged", "--worktree", "binary")
        self.cli("create", record=self.repo / "request.json", error="outside")
        self.record.write_bytes(b"existing")
        self.cli("create", error="error:")
        self.assertEqual(self.record.read_bytes(), b"existing")


if __name__ == "__main__":
    unittest.main()
