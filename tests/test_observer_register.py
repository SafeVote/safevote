"""Storage boundaries only. test_observer_authorization.ts supplies signed inputs."""
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import observer_register as store

FIRST, SECOND = b"first approval\n", b"second approval\n"
ROOT, NEXT = hashlib.sha256(FIRST).hexdigest(), hashlib.sha256(SECOND).hexdigest()
CONFLICT = dict(revision=2, previousSha256=ROOT, firstSha256=NEXT,
                secondSha256="c" * 64, result="signed-disagreement")


def stored(path):
    with closing(sqlite3.connect(path)) as db:
        body, = db.execute("SELECT body FROM observer_register").fetchone()
    return json.loads(body)


class RegisterTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "distribution.sqlite"
        self.reviewer = Path(folder.name) / "independent" / "review.sqlite"
        self.reviewer.parent.mkdir(mode=0o700)
        self.pair = self.path, self.reviewer
        self.copy = self.path.with_name("copy")
        store.initialize(*self.pair, 1, ROOT)

    def test_publish_exact_bytes(self):
        with self.assertRaises(ValueError):
            store.distribute(*self.pair, 1, self.copy, FIRST.rstrip())
        self.assertFalse(self.copy.exists())

    def test_interrupted_update(self):
        # Stop just after SQLite executes the UPDATE, before commit.
        result = subprocess.run([sys.executable, "-IB", __file__, "interrupt", *self.pair], timeout=15)
        self.assertEqual(result.returncode, 47)
        store.advance(*self.pair, 2, ROOT, NEXT)
        store.distribute(*self.pair, 2, self.copy, SECOND)
        self.assertEqual(self.copy.read_bytes(), SECOND)

    def test_interrupted_pause(self):
        # Lose the distribution commit after the reviewer committed the conflict.
        result = subprocess.run([sys.executable, "-IB", __file__, "gap", *self.pair], timeout=15)
        self.assertEqual(result.returncode, 49)
        self.assertIsNone(stored(self.path)["pause"])
        self.assertEqual(stored(self.reviewer)["pause"], CONFLICT)
        with self.assertRaises(ValueError):
            store.distribute(*self.pair, 1, self.copy, FIRST)
        self.assertFalse(self.copy.exists())

    def test_substitution(self):
        # Other valid reviewers of the same root are not this register's peer.
        other = self.reviewer.with_name("other.sqlite")
        store.initialize(self.path.with_name("other.sqlite"), other, 1, ROOT)
        for left, right in ((self.path, other), (self.reviewer, self.path),
                            (self.path, self.path)):
            with self.assertRaises(ValueError):
                store.distribute(left, right, 1, self.copy, FIRST)
        with closing(sqlite3.connect(self.reviewer)) as db, db:
            db.execute("UPDATE observer_register SET checksum=zeroblob(32)")
        with self.assertRaises(ValueError):
            store.distribute(*self.pair, 1, self.copy, FIRST)
        self.assertFalse(self.copy.exists())

    def test_lock_through_publication(self):
        def competing_writer(*_):
            for database in self.pair:
                attempt = subprocess.run([sys.executable, "-IB", __file__, "race", database],
                                         timeout=15)
                self.assertEqual(attempt.returncode, 48)
        with patch.object(store, "publish", competing_writer):
            store.distribute(*self.pair, 1, self.copy, FIRST)
        store.advance(*self.pair, 2, ROOT, NEXT)

    def test_stale_or_damaged(self):
        backup = self.path.read_bytes()
        store.advance(*self.pair, 2, ROOT, NEXT)
        self.path.write_bytes(backup)
        with self.assertRaises(ValueError):
            store.distribute(*self.pair, 2, self.copy, SECOND)
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("UPDATE observer_register SET checksum=zeroblob(32)")
        with self.assertRaises(ValueError):
            store.distribute(*self.pair, 1, self.copy, FIRST)
        self.assertFalse(self.copy.exists())


if __name__ == "__main__":
    if sys.argv[1:2] == ["race"]:
        with closing(sqlite3.connect(sys.argv[2], timeout=0)) as writer:
            writer.execute("UPDATE observer_register SET checksum=zeroblob(32)")
            try:
                writer.commit()
            except sqlite3.OperationalError as error:
                if "locked" in str(error):
                    sys.exit(48)
                raise
    elif sys.argv[1:2] in (["interrupt"], ["gap"]):
        class Interrupted(sqlite3.Connection):
            def execute(self, query, *args):
                result = super().execute(query, *args)
                if sys.argv[1] == "interrupt" and query.startswith("UPDATE observer_register"):
                    os._exit(47)
                return result

            def __exit__(self, *args):
                super().__exit__(*args)
                if sys.argv[1] == "gap" and args[0] is None:
                    os._exit(49)

        with patch.object(sqlite3, "connect", lambda *a, **kw: Interrupted(*a, **kw)):
            if sys.argv[1] == "gap":
                store.pause(*sys.argv[2:], CONFLICT)
            else:
                store.advance(*sys.argv[2:], 2, ROOT, NEXT)
    else:
        unittest.main()
