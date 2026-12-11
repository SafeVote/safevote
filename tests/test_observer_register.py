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
import observer_pause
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
        self.authority = Path(folder.name) / "authority" / "pause.sqlite"
        self.authority.parent.mkdir(mode=0o700)
        self.files = self.path, self.reviewer, self.authority
        self.copy = self.path.with_name("copy")
        self.pin = store.initialize(*self.files, 1, ROOT)
        self.registers = *self.files, self.pin

    def test_publish_exact_bytes(self):
        with self.assertRaises(ValueError):
            store.distribute(*self.registers, 1, self.copy, FIRST.rstrip())
        self.assertFalse(self.copy.exists())

    def test_interrupted_update(self):
        # Stop just after SQLite executes the UPDATE, before commit.
        result = subprocess.run([sys.executable, "-IB", __file__, "interrupt", *self.registers], timeout=15)
        self.assertEqual(result.returncode, 47)
        store.advance(*self.registers, 2, ROOT, NEXT)
        store.distribute(*self.registers, 2, self.copy, SECOND)
        self.assertEqual(self.copy.read_bytes(), SECOND)

    def test_interrupted_pause(self):
        # Lose the distribution commit after the reviewer committed the conflict.
        result = subprocess.run([sys.executable, "-IB", __file__, "gap", *self.registers], timeout=15)
        self.assertEqual(result.returncode, 49)
        self.assertIsNone(stored(self.path)["pause"])
        self.assertEqual(stored(self.reviewer)["pause"], CONFLICT)
        self.assertEqual(store.check_pause(*self.registers, CONFLICT),
                         dict(status="partial", recordedBy=["interlock", "pause-store", "reviewer"], revision=2))
        with self.assertRaises(ValueError):
            store.distribute(*self.registers, 1, self.copy, FIRST)
        self.assertFalse(self.copy.exists())

    def test_inspect_interlock_before_sql(self):
        # The exact report survived, but no SQL file has changed.
        before = [p.read_bytes() for p in self.files]
        marker = Path(str(self.authority) + ".interlock")
        initial = marker.read_bytes()
        stop = observer_pause._stop

        def interrupt(*args):
            stop(*args)
            raise OSError("power lost after durable interlock")

        with patch.object(observer_pause, "_stop", interrupt), self.assertRaises(OSError):
            store.pause(*self.registers, CONFLICT)
        stopped = marker.read_bytes()
        self.assertNotEqual(initial, stopped)
        self.assertEqual(store.check_pause(*self.registers, CONFLICT),
                         dict(status="partial", recordedBy=["interlock"], revision=2))
        self.assertEqual(before, [p.read_bytes() for p in self.files])
        self.assertEqual(marker.read_bytes(), stopped)
        with self.assertRaises(ValueError):
            store.check_pause(*self.registers, dict(CONFLICT, firstSha256="a" * 64))
        store.pause(*self.registers, CONFLICT)
        marker.write_bytes(initial)  # Even an earlier valid copy cannot clear the SQL evidence.
        self.assertEqual(store.check_pause(*self.registers, CONFLICT),
                         dict(status="partial", recordedBy=["pause-store", "reviewer", "register"], revision=2))

    def test_inspect_requires_all_files(self):
        store.pause(*self.registers, CONFLICT)
        for path in (*self.files, Path(str(self.authority) + ".interlock")):
            with self.subTest(path=path):
                original = path.read_bytes()
                path.unlink()
                with self.assertRaises((OSError, sqlite3.Error)):
                    store.check_pause(*self.registers, CONFLICT)
                self.assertFalse(path.exists())
                path.write_bytes(b"damaged")
                path.chmod(0o600)
                with self.assertRaises((ValueError, sqlite3.Error)):
                    store.check_pause(*self.registers, CONFLICT)
                self.assertEqual(path.read_bytes(), b"damaged")
                path.write_bytes(original)
        with self.assertRaises(ValueError):
            store.check_pause(*self.registers, dict(CONFLICT, revision=3))

    def test_inspect_pins_and_locks(self):
        read = observer_pause._read

        def competing_writer(path):
            for database in self.files:
                self.assert_locked(database)
            return read(path)

        with patch.object(observer_pause, "_read", competing_writer):
            self.assertEqual(store.check_pause(*self.registers, CONFLICT)["status"], "no-record")
        backup = self.path.read_bytes()
        store.advance(*self.registers, 2, ROOT, NEXT)
        self.path.write_bytes(backup)
        with self.assertRaises(ValueError):
            store.check_pause(*self.registers, CONFLICT)

    def test_substitution(self):
        # Other valid reviewers of the same root are not this register's peer.
        other = self.reviewer.with_name("other.sqlite")
        store.initialize(self.path.with_name("other.sqlite"), other, self.authority.with_name("other.sqlite"), 1, ROOT)
        for left, right in ((self.path, other), (self.reviewer, self.path),
                            (self.path, self.path)):
            with self.assertRaises(ValueError):
                store.distribute(left, right, self.authority, self.pin, 1, self.copy, FIRST)
        with closing(sqlite3.connect(self.reviewer)) as db, db:
            db.execute("UPDATE observer_register SET checksum=zeroblob(32)")
        with self.assertRaises(ValueError):
            store.distribute(*self.registers, 1, self.copy, FIRST)
        self.assertFalse(self.copy.exists())

    def test_replaced_authority(self):
        # Even an active replacement created for the very same pair and
        # signed root, with its own valid pin, cannot rebind the mirrors.
        other = self.authority.with_name("replacement.sqlite")
        fresh = observer_pause.create(other, stored(self.path)["pair"], ROOT)
        for authority, pin in ((other, fresh), (other, self.pin), (self.authority, fresh)):
            with self.assertRaises(ValueError):
                store.advance(self.path, self.reviewer, authority, pin, 2, ROOT, NEXT)
            with self.assertRaises(ValueError):
                store.distribute(self.path, self.reviewer, authority, pin, 1, self.copy, FIRST)
        self.assertFalse(self.copy.exists())
        store.check_current(*self.registers, 1, ROOT)

    def assert_locked(self, database):
        attempt = subprocess.run([sys.executable, "-IB", __file__, "race", database], timeout=15)
        self.assertEqual(attempt.returncode, 48)

    def test_lock_through_publication(self):
        def competing_writer(*_):
            for database in self.files:
                self.assert_locked(database)
        with patch.object(store, "publish", competing_writer):
            store.distribute(*self.registers, 1, self.copy, FIRST)
        store.advance(*self.registers, 2, ROOT, NEXT)

    def test_lock_through_advance(self):
        commits = []
        def committed():
            self.assert_locked(self.authority)
            commits.append(True)

        class Monitor(sqlite3.Connection):
            def __exit__(self, *args):
                changed = self.total_changes
                super().__exit__(*args)
                if changed:
                    committed()

        with patch.object(sqlite3, "connect", lambda *a, **kw: Monitor(*a, **kw)):
            store.advance(*self.registers, 2, ROOT, NEXT)
        self.assertEqual(len(commits), 2)

    def test_stale_or_damaged(self):
        backup = self.path.read_bytes()
        store.advance(*self.registers, 2, ROOT, NEXT)
        self.path.write_bytes(backup)
        with self.assertRaises(ValueError):
            store.distribute(*self.registers, 2, self.copy, SECOND)
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("UPDATE observer_register SET checksum=zeroblob(32)")
        with self.assertRaises(ValueError):
            store.distribute(*self.registers, 1, self.copy, FIRST)
        self.assertFalse(self.copy.exists())


if __name__ == "__main__":
    if sys.argv[1:2] == ["race"]:
        with closing(sqlite3.connect(sys.argv[2], timeout=0)) as writer:
            try:
                writer.execute("BEGIN EXCLUSIVE")
            except sqlite3.OperationalError as error:
                if "locked" in str(error):
                    sys.exit(48)
                raise
    elif sys.argv[1:2] in (["interrupt"], ["gap"]):
        class Interrupted(sqlite3.Connection):
            def execute(self, query, *args):
                result = super().execute(query, *args)
                if query.startswith("UPDATE observer_register"):
                    self.mirror = True
                    if sys.argv[1] == "interrupt":
                        os._exit(47)
                return result

            def __exit__(self, *args):
                super().__exit__(*args)
                if sys.argv[1] == "gap" and args[0] is None and getattr(self, "mirror", False):
                    os._exit(49)

        with patch.object(sqlite3, "connect", lambda *a, **kw: Interrupted(*a, **kw)):
            if sys.argv[1] == "gap":
                store.pause(*sys.argv[2:], CONFLICT)
            else:
                store.advance(*sys.argv[2:], 2, ROOT, NEXT)
    else:
        unittest.main()
