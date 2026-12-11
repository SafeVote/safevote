"""Storage tests only. The office CLI verifies actual signatures and the chain."""
from contextlib import closing, contextmanager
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
import observer_pause as store

PAIR, ROOT = "a" * 64, "b" * 64
CONFLICT = dict(revision=2, previousSha256=ROOT, firstSha256="c" * 64,
                secondSha256="d" * 64, result="signed-disagreement")


def child(mode, path, pin):
    args = path, pin, PAIR, ROOT, CONFLICT
    if mode == "race":
        connect = sqlite3.connect
        with patch.object(sqlite3, "connect", lambda *a, **kw: connect(*a, timeout=0, **kw)):
            try:
                store.pause(*args)
            except sqlite3.OperationalError as exc:
                if "locked" in str(exc):
                    os._exit(41)
                raise
    elif mode == "interrupt":
        locked = store._locked

        @contextmanager
        def before_commit(*a, **kw):
            with locked(*a, **kw) as (db, nonce):
                assert db.execute("PRAGMA synchronous").fetchone() == (2,)
                yield db, nonce
                body, = db.execute("SELECT body FROM observer_pause").fetchone()
                assert json.loads(body)["pause"] == CONFLICT
                os._exit(42)

        with patch.object(store, "_locked", before_commit):
            store.pause(*args)
    elif mode == "lost-reply":
        store.pause(*args)
        os._exit(43)
    raise AssertionError(mode)


class PauseTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "pause ?#.sqlite"
        self.pin = store.create(self.path, PAIR, ROOT)
        self.scope = self.path, self.pin, PAIR, ROOT

    def refused(self, *args):
        with self.assertRaises((ValueError, OSError, sqlite3.Error)):
            with store.active(*args):
                self.fail("untrusted pause authority reached publication")
        with self.assertRaises((ValueError, OSError, sqlite3.Error)):
            store.pause(*args, CONFLICT)

    def process(self, mode, expected):
        result = subprocess.run([sys.executable, "-IB", __file__, mode, self.path, self.pin],
                                timeout=15)
        self.assertEqual(result.returncode, expected)

    def test_independent_pin(self):
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)
        with self.assertRaises(FileExistsError):
            store.create(self.path, PAIR, ROOT)
        other = self.path.with_name("other")
        new = store.create(other, PAIR, ROOT)
        self.assertNotEqual(new, self.pin)
        self.refused(other, self.pin, PAIR, ROOT)
        self.refused(self.path, new, PAIR, ROOT)
        self.refused(self.path, self.pin, ROOT, PAIR)
        self.refused(self.path, self.pin, PAIR, PAIR)
        self.refused(self.path, "A" * 64, PAIR, ROOT)
        with store.active(*self.scope):
            pass

    def test_missing_and_replaced(self):
        self.path.unlink()
        self.refused(*self.scope)
        self.assertFalse(self.path.exists())
        store.create(self.path, PAIR, ROOT)
        self.refused(*self.scope)

    def test_private_paths(self):
        alias = self.path.with_name("alias")
        alias.symlink_to(self.path)
        self.refused(alias, self.pin, PAIR, ROOT)
        alias.unlink()
        os.link(self.path, alias)
        self.refused(*self.scope)
        alias.unlink()
        self.path.chmod(0o644)
        self.refused(*self.scope)
        self.path.chmod(0o600)
        self.path.parent.chmod(0o755)
        self.refused(*self.scope)

    def test_corruption(self):
        original = self.path.read_bytes()
        for sql in ("DELETE FROM observer_pause",
                    "UPDATE observer_pause SET checksum=zeroblob(32)",
                    "UPDATE observer_pause SET body=x'00'",
                    "CREATE TABLE extra(id)",
                    "PRAGMA journal_mode=WAL"):
            with self.subTest(sql=sql):
                self.path.write_bytes(original)
                with closing(sqlite3.connect(self.path)) as db, db:
                    db.execute(sql).fetchall()
                self.refused(*self.scope)

    def test_bad_scope_with_consistent_checksum(self):
        with closing(sqlite3.connect(self.path)) as db, db:
            body, = db.execute("SELECT body FROM observer_pause").fetchone()
            data = json.loads(body)
            data["root"] = PAIR
            edited = store._json(data)
            checksum = hashlib.sha256(edited).digest()
            db.execute("UPDATE observer_pause SET body=?,checksum=?", (edited, checksum))
        self.refused(*self.scope)
        self.refused(self.path, checksum.hex(), PAIR, ROOT)

    def test_not_a_conflict(self):
        for change in (dict(result="same-approval"), dict(firstSha256=CONFLICT["secondSha256"]),
                       dict(revision=True), dict(previousSha256=PAIR), dict(extra="field")):
            with self.assertRaises(ValueError):
                store.pause(*self.scope, {**CONFLICT, **change})
        store.pause(*self.scope, {**CONFLICT, "result": "same-statement"})
        self.refused(*self.scope)

    def test_shared_lock_until_release(self):
        with store.active(*self.scope):
            self.process("race", 41)
        store.pause(*self.scope, CONFLICT)
        self.refused(*self.scope)

    def test_interrupted_stop_and_lost_reply(self):
        self.process("interrupt", 42)
        with store.active(*self.scope):
            pass
        self.process("lost-reply", 43)
        with closing(sqlite3.connect(self.path)) as db:
            body, checksum = db.execute("SELECT body,checksum FROM observer_pause").fetchone()
        self.assertEqual(json.loads(body)["pause"], CONFLICT)
        self.assertEqual(hashlib.sha256(body).digest(), checksum)
        self.refused(*self.scope)
        self.refused(self.path, checksum.hex(), PAIR, ROOT)

    def test_restoring_the_authority_loses_the_stop(self):
        # The original active image still has the correct pin. Custody of this
        # third file must be independent of both local register backups.
        original = self.path.read_bytes()
        store.pause(*self.scope, CONFLICT)
        self.refused(*self.scope)
        self.path.write_bytes(original)
        with store.active(*self.scope):
            pass


if __name__ == "__main__":
    if len(sys.argv) == 4:
        child(*sys.argv[1:])
    unittest.main()
