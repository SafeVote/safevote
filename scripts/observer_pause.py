"""Irreversible stop for one paired observer register in a test election.

Keep this file and its initial digest outside the two register backups.
The signed root binds the office, election, observer and source. SQLite
cannot establish independent custody or detect rollback of all three files.
"""
from contextlib import closing, contextmanager
import hashlib
import json
from pathlib import Path
import secrets
import sqlite3
import tempfile

from kit_attest import _json
from observer_history import DIGEST, publish
from observer_storage import locked_store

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
    body = _json(dict(format="safevote-observer-pause-v1", pair=pair, root=root,
                      nonce=nonce, pause=report))
    return body, hashlib.sha256(body).digest()


def create(path, pair, root):
    """Provision once and return the externally retained active-state pin."""
    row = _row(pair, root, secrets.token_hex(32))
    with tempfile.TemporaryDirectory() as directory:
        fresh = Path(directory) / "pause.sqlite"
        with closing(sqlite3.connect(fresh)) as db, db:
            db.execute(SCHEMA)
            db.execute("INSERT INTO observer_pause VALUES(1,?,?)", row)
        publish(path, fresh.read_bytes())
    return row[1].hex()


@contextmanager
def _locked(path, expected, pair, root, *, write):
    with locked_store(path, SCHEMA, write=write) as db:
        # Bound reads even when a damaged database violates its own constraints.
        rows = db.execute("SELECT id,substr(body,1,2049),substr(checksum,1,33) "
                          "FROM observer_pause LIMIT 2").fetchall()
        if len(rows) != 1 or rows[0][0] != 1 or not _digest(expected):
            raise ValueError("invalid pause store")
        _, body, checksum = rows[0]
        if (not isinstance(body, bytes) or not isinstance(checksum, bytes) or len(body) > 2048
                or checksum.hex() != expected or hashlib.sha256(body).digest() != checksum):
            raise ValueError("paused or mismatched authority")
        state = json.loads(body)
        nonce = state.get("nonce") if isinstance(state, dict) else None
        if (body, checksum) != _row(pair, root, nonce):
            raise ValueError("wrong pause authority")
        yield db, nonce


@contextmanager
def active(path, expected, pair, root):
    """Hold this shared lock through publication or both advance commits."""
    with _locked(path, expected, pair, root, write=False):
        yield


def pause(path, expected, pair, root, report):
    """Caller verifies signatures and predecessor under both register locks."""
    fields = {"revision", "previousSha256", "firstSha256", "secondSha256", "result"}
    if (not isinstance(report, dict) or set(report) != fields
            or report["result"] not in ("same-statement", "signed-disagreement")
            or type(report["revision"]) is not int or not 2 <= report["revision"] < 2**53
            or not all(_digest(report[k]) for k in ("previousSha256", "firstSha256", "secondSha256"))
            or report["firstSha256"] == report["secondSha256"]
            or (report["revision"] == 2 and report["previousSha256"] != root)):
        raise ValueError("expected verified conflict")
    with _locked(path, expected, pair, root, write=True) as (db, nonce):
        db.execute("UPDATE observer_pause SET body=?,checksum=? WHERE id=1",
                   _row(pair, root, nonce, report))
