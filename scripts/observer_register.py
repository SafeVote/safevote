"""Paired reviewer and distribution registers for one synthetic approval chain."""
from contextlib import closing, contextmanager
import hashlib
import json
import os
from pathlib import Path
import secrets
import sqlite3
import stat
import tempfile

from kit_attest import _json
from observer_history import DIGEST, publish

# Bound a single rehearsal and reserve space to pause at the last revision.
LIMIT = 4096
SCHEMA = """CREATE TABLE observer_register(
  id INTEGER PRIMARY KEY CHECK(id=1),
  body BLOB NOT NULL CHECK(length(body) BETWEEN 1 AND 524288),
  checksum BLOB NOT NULL CHECK(length(checksum)=32)
) STRICT"""


def _row(pair, role, history, pause=None):
    body = _json(dict(pair=pair, role=role, history=history, pause=pause))
    return body, hashlib.sha256(body).digest()


def _separate(path, reviewer):
    if Path(path).parent.samefile(Path(reviewer).parent):
        raise ValueError("use separate private directories")


def initialize(path, reviewer, number, digest):
    if number != 1 or not DIGEST.fullmatch(digest):
        raise ValueError("expected independently confirmed root")
    _separate(path, reviewer)
    if os.path.lexists(path) or os.path.lexists(reviewer):
        raise ValueError("register already exists")
    pair = secrets.token_hex(32)
    _create(reviewer, pair, "reviewer", digest)
    _create(path, pair, "distribution", digest)


def _create(path, pair, role, digest):
    # Keep an empty database or unfinished schema off the provisioned path.
    with tempfile.TemporaryDirectory() as tmp:
        fresh = Path(tmp) / "register.sqlite"
        with closing(sqlite3.connect(fresh)) as db, db:
            db.execute(SCHEMA)
            db.execute("INSERT INTO observer_register VALUES(1,?,?)", _row(pair, role, [digest]))
        publish(path, fresh.read_bytes())


def _private(path):
    info = path.lstat()
    parent = path.parent.lstat()
    if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1
            or not stat.S_ISDIR(parent.st_mode)
            or any(st.st_uid != os.getuid() or st.st_mode & 0o077 for st in (info, parent))):
        raise ValueError("expected private register")
    return info.st_dev, info.st_ino


def _active(db, role):
    schema = db.execute("SELECT sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' LIMIT 2")
    if schema.fetchall() != [(SCHEMA,)]:
        raise ValueError("unexpected register schema")
    row = db.execute("SELECT body,checksum FROM observer_register WHERE id=1 "
                     "AND length(body) BETWEEN 1 AND 524288 AND length(checksum)=32").fetchone()
    if not row or hashlib.sha256(row[0]).digest() != row[1]:
        raise ValueError("damaged register")
    data = json.loads(row[0])
    if not isinstance(data, dict) or data.get("pause") is not None:
        raise ValueError("paused or invalid register")
    pair = data.get("pair")
    if not isinstance(pair, str) or not DIGEST.fullmatch(pair) or data.get("role") != role:
        raise ValueError("unexpected register identity")
    history = data.get("history")
    if (not isinstance(history, list) or not 1 <= len(history) <= LIMIT
            or not all(isinstance(x, str) and DIGEST.fullmatch(x) for x in history)
            or len(set(history)) != len(history) or _row(pair, role, history)[0] != row[0]):
        raise ValueError("paused or invalid register")
    return pair, history


@contextmanager
def _locked(path, role, reader):
    # Readers must hold a SHARED lock through publication. WAL would allow
    # another process to commit a pause while the old reader is still active.
    path = Path(path).absolute()
    identity = _private(path)
    uri = path.as_uri() + ("?mode=ro" if reader else "?mode=rw")
    with closing(sqlite3.connect(uri, uri=True, isolation_level=None)) as db, db:
        db.execute("PRAGMA trusted_schema=OFF")
        if not reader:
            db.execute("PRAGMA synchronous=FULL")
        db.execute("BEGIN" if reader else "BEGIN IMMEDIATE")
        state = _active(db, role)
        if db.execute("PRAGMA journal_mode").fetchone() != ("delete",) or _private(path) != identity:
            raise ValueError("unsafe register")
        yield db, state
        if _private(path) != identity:
            raise ValueError("register changed")


def _paired(path, reviewer, work, *, reader=False):
    _separate(path, reviewer)
    # Always lock distribution first. The inner transaction commits the
    # reviewer decision first. A crash between commits leaves a refusal.
    with _locked(path, "distribution", reader) as (local, state):
        with _locked(reviewer, "reviewer", reader) as (independent, retained):
            if state != retained:
                raise ValueError("registers disagree")
            pair, history = state
            if reader:
                work(history)
                return
            updated, report = work(history)
            for db, role in ((independent, "reviewer"), (local, "distribution")):
                db.execute("UPDATE observer_register SET body=?,checksum=?",
                           _row(pair, role, updated, report))


def advance(path, reviewer, number, prior, digest):
    def commit(history):
        if (number != len(history) + 1 or history[-1] != prior or number > LIMIT
                or not DIGEST.fullmatch(digest) or digest in history):
            raise ValueError("unexpected successor")
        return [*history, digest], None
    _paired(path, reviewer, commit)


def pause(path, reviewer, report):
    # The signed pair can surface after the reviewer advanced past its parent.
    def commit(history):
        previous = report["revision"] - 2
        if (report["result"] not in ("signed-disagreement", "same-statement")
                or not 0 <= previous < len(history) or history[previous] != report["previousSha256"]):
            raise ValueError("no conflicting pair on this chain")
        return history, report
    _paired(path, reviewer, commit)


def check_current(path, reviewer, number, digest, *, on_match=None):
    def check(history):
        if number != len(history) or digest != history[-1]:
            raise ValueError("stale register")
        if on_match is not None:
            on_match()
    _paired(path, reviewer, check, reader=True)


def distribute(path, reviewer, number, output, approval):
    # Match the bytes we will actually publish against both registers.
    digest = hashlib.sha256(approval).hexdigest()
    check_current(path, reviewer, number, digest, on_match=lambda: publish(output, approval))
