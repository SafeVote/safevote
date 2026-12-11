"""Storage boundaries only. test_observer_authorization.ts supplies signed inputs."""
from contextlib import closing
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

ROOT, NEXT = "a" * 64, "b" * 64


class RegisterTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "review.sqlite"
        self.copy = self.path.with_name("copy")
        store.initialize(self.path, 1, ROOT)

    def test_interrupted_update(self):
        # Stop just after SQLite executes the UPDATE, before commit.
        result = subprocess.run([sys.executable, "-IB", __file__, "interrupt", str(self.path)], timeout=15)
        self.assertEqual(result.returncode, 47)
        store.advance(self.path, 2, ROOT, NEXT)
        store.distribute(self.path, 2, NEXT, self.copy, b"notice")
        self.assertEqual(self.copy.read_bytes(), b"notice")

    def test_lock_through_publication(self):
        def competing_writer(*_):
            attempt = subprocess.run([sys.executable, "-IB", __file__, "race", str(self.path)],
                                     timeout=15)
            self.assertEqual(attempt.returncode, 48)
        with patch.object(store, "publish", competing_writer):
            store.distribute(self.path, 1, ROOT, self.copy, b"notice")
        store.advance(self.path, 2, ROOT, NEXT)

    def test_stale_or_damaged(self):
        backup = self.path.read_bytes()
        store.advance(self.path, 2, ROOT, NEXT)
        self.path.write_bytes(backup)
        with self.assertRaises(ValueError):
            store.distribute(self.path, 2, NEXT, self.copy, b"notice")
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("UPDATE observer_register SET checksum=zeroblob(32)")
        with self.assertRaises(ValueError):
            store.distribute(self.path, 1, ROOT, self.copy, b"notice")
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
    elif sys.argv[1:2] == ["interrupt"]:
        class Interrupted(sqlite3.Connection):
            def execute(self, query, *args):
                result = super().execute(query, *args)
                if query.startswith("UPDATE observer_register"):
                    os._exit(47)
                return result

        with patch.object(sqlite3, "connect", lambda *a, **kw: Interrupted(*a, **kw)):
            store.advance(sys.argv[2], 2, ROOT, NEXT)
    else:
        unittest.main()
