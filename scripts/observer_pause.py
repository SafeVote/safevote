"""Irreversible stop for one paired observer register in a test election.

Keep this authority, its interlock and its pin outside the register backups.
The signed root binds the office, election, observer and source. SQLite
cannot establish independent custody or detect rollback of all four files.
"""
from contextlib import closing, contextmanager
import hashlib
import json
import os
from pathlib import Path
import secrets
import sqlite3
import tempfile

from kit_attest import _json
from observer_history import DIGEST, publish
from observer_storage import _private, locked_store

SCHEMA = """CREATE TABLE observer_pause(
  id INTEGER PRIMARY KEY CHECK(id=1),
  body BLOB NOT NULL CHECK(length(body) BETWEEN 1 AND 2048),
  checksum BLOB NOT NULL CHECK(length(checksum)=32)
) STRICT"""


def _digest(value):
    return isinstance(value, str) and DIGEST.fullmatch(value)


def _row(pair, root, nonce, report=None):
    if not all(map(_digest, (pair, root, nonce))):
        raise ValueError("invalid pause scope")
    body = _json(dict(format="safevote-observer-pause-v2", pair=pair, root=root,
                      nonce=nonce, pause=report))
    return body, hashlib.sha256(body).digest()


def _interlock(path):
    path = Path(path)
    return path.with_name(path.name + ".interlock")


def _read(path):
    identity = _private(path)
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
    with os.fdopen(os.open(path, flags), "rb") as stream:
        info = os.fstat(stream.fileno())
        if (info.st_dev, info.st_ino) != identity:
            raise ValueError("pause interlock changed")
        return stream.read(2049)


def _stop(path, active, stopped):
    # The exclusive SQLite lock excludes readers and other pause writers.
    # On a retry the first rename may have survived without the directory
    # sync. Require the same decision and sync again before the SQL update.
    current = _read(path)
    if current == active:
        fd, name = tempfile.mkstemp(prefix=".stop-", dir=path.parent)
        try:
            with os.fdopen(fd, "wb") as stream:
                os.fchmod(fd, 0o600)
                stream.write(stopped)
                stream.flush()
                os.fsync(fd)
            os.replace(name, path)
        finally:
            Path(name).unlink(missing_ok=True)
    elif current != stopped:
        raise ValueError("mismatched pause interlock")
    directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)
    if _read(path) != stopped:
        raise ValueError("pause interlock not retained")


def create(path, pair, root):
    """Provision once and return the externally retained active-state pin."""
    interlock = _interlock(path)
    if os.path.lexists(interlock):
        raise FileExistsError("pause interlock already exists")
    row = _row(pair, root, secrets.token_hex(32))
    with tempfile.TemporaryDirectory() as directory:
        fresh = Path(directory) / "pause.sqlite"
        with closing(sqlite3.connect(fresh)) as db, db:
            db.execute(SCHEMA)
            db.execute("INSERT INTO observer_pause VALUES(1,?,?)", row)
        publish(path, fresh.read_bytes())
    publish(interlock, row[0])
    return row[1].hex()


def _stored(db, expected, pair, root):
    # Even when the row has changed, its original active form must match
    # the independent pin. The caller checks the exact observed body.
    rows = db.execute("SELECT id,substr(body,1,2049),substr(checksum,1,33) "
                      "FROM observer_pause LIMIT 2").fetchall()
    if len(rows) != 1 or rows[0][0] != 1 or not _digest(expected):
        raise ValueError("invalid pause store")
    _, body, checksum = rows[0]
    if (not isinstance(body, bytes) or not isinstance(checksum, bytes) or len(body) > 2048
            or hashlib.sha256(body).digest() != checksum):
        raise ValueError("damaged pause authority")
    state = json.loads(body)
    nonce = state.get("nonce") if isinstance(state, dict) else None
    active, pin = _row(pair, root, nonce)
    if pin.hex() != expected:
        raise ValueError("wrong pause authority")
    return body, active, nonce


@contextmanager
def _locked(path, expected, pair, root, *, write):
    with locked_store(path, SCHEMA, write=write, exclusive=write) as db:
        body, active, nonce = _stored(db, expected, pair, root)
        if body != active:
            raise ValueError("paused or mismatched authority")
        if not write and _read(_interlock(path)) != body:
            raise ValueError("paused or mismatched interlock")
        yield db, nonce


@contextmanager
def active(path, expected, pair, root):
    """Hold this shared lock through publication or both advance commits."""
    with _locked(path, expected, pair, root, write=False):
        yield


def _conflict(root, report):
    fields = {"revision", "previousSha256", "firstSha256", "secondSha256", "result"}
    if (not isinstance(report, dict) or set(report) != fields
            or report["result"] not in ("same-statement", "signed-disagreement")
            or type(report["revision"]) is not int or not 2 <= report["revision"] < 2**53
            or not all(_digest(report[k]) for k in ("previousSha256", "firstSha256", "secondSha256"))
            or report["firstSha256"] == report["secondSha256"]
            or (report["revision"] == 2 and report["previousSha256"] != root)):
        raise ValueError("expected verified conflict")


def check_pause(path, expected, pair, root, report):
    """Read both records under the same lock a pause writer needs exclusively."""
    _conflict(root, report)
    with locked_store(path, SCHEMA, write=False) as db:
        body, active, nonce = _stored(db, expected, pair, root)
        stopped, _ = _row(pair, root, nonce, report)
        interlock = _read(_interlock(path))
        if body not in (active, stopped) or interlock not in (active, stopped):
            raise ValueError("unexpected pause evidence")
        return interlock == stopped, body == stopped


def pause(path, expected, pair, root, report):
    """Caller verifies signatures and predecessor under both register locks."""
    _conflict(root, report)
    with _locked(path, expected, pair, root, write=True) as (db, nonce):
        stopped = _row(pair, root, nonce, report)
        _stop(_interlock(path), _row(pair, root, nonce)[0], stopped[0])
        db.execute("UPDATE observer_pause SET body=?,checksum=? WHERE id=1", stopped)
