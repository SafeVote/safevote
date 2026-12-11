"""Two approval registers and an independently pinned stop for one rehearsal."""
from contextlib import ExitStack, closing, contextmanager
import hashlib
import json
import os
from pathlib import Path
import secrets
import sqlite3
import tempfile

import observer_pause
from observer_storage import locked_store
from kit_attest import _json
from observer_history import DIGEST, publish

# Bound a single rehearsal and reserve space to pause at the last revision.
LIMIT = 4096
SCHEMA = """CREATE TABLE observer_register(
  id INTEGER PRIMARY KEY CHECK(id=1),
  body BLOB NOT NULL CHECK(length(body) BETWEEN 1 AND 524288),
  checksum BLOB NOT NULL CHECK(length(checksum)=32)
) STRICT"""


def _row(pair, role, pause_id, history, pause=None):
    body = _json(dict(pair=pair, role=role, pauseId=pause_id, history=history, pause=pause))
    return body, hashlib.sha256(body).digest()


def _separate(path, reviewer, pause_store):
    parents = [Path(p).parent.stat() for p in (path, reviewer, pause_store)]
    if len({(p.st_dev, p.st_ino) for p in parents}) != 3:
        raise ValueError("use three separate private directories")


def initialize(path, reviewer, pause_store, number, digest):
    if number != 1 or not DIGEST.fullmatch(digest):
        raise ValueError("expected independently confirmed root")
    _separate(path, reviewer, pause_store)
    if any(os.path.lexists(p) for p in (path, reviewer, pause_store)):
        raise ValueError("register already exists")
    pair = secrets.token_hex(32)
    pause_id = observer_pause.create(pause_store, pair, digest)
    _create(reviewer, pair, "reviewer", pause_id, digest)
    _create(path, pair, "distribution", pause_id, digest)
    return pause_id


def _create(path, pair, role, pause_id, digest):
    # Keep an empty database or unfinished schema off the provisioned path.
    with tempfile.TemporaryDirectory() as tmp:
        fresh = Path(tmp) / "register.sqlite"
        with closing(sqlite3.connect(fresh)) as db, db:
            db.execute(SCHEMA)
            db.execute("INSERT INTO observer_register VALUES(1,?,?)", _row(pair, role, pause_id, [digest]))
        publish(path, fresh.read_bytes())


def _active(db, role, pause_id):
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
            or len(set(history)) != len(history)
            or _row(pair, role, pause_id, history)[0] != row[0]):
        raise ValueError("paused or invalid register")
    return pair, history


@contextmanager
def _locked(path, role, pause_id, reader):
    with locked_store(path, SCHEMA, write=not reader) as db:
        yield db, _active(db, role, pause_id)


def _paired(path, reviewer, pause_store, pause_id, work, *, reader=False):
    _separate(path, reviewer, pause_store)
    # Acquire the authority only after checking the two locked mirrors.
    # ExitStack keeps its live read through publication or BOTH commits.
    with ExitStack() as live, _locked(path, "distribution", pause_id, reader) as (local, state):
        with _locked(reviewer, "reviewer", pause_id, reader) as (independent, retained):
            if state != retained:
                raise ValueError("registers disagree")
            pair, history = state
            scope = pause_store, pause_id, pair, history[0]
            if reader:
                live.enter_context(observer_pause.active(*scope))
                work(history)
                return
            updated, report = work(history)
            if report is None:
                live.enter_context(observer_pause.active(*scope))
            else:
                # This commit survives a crash before either local write.
                observer_pause.pause(*scope, report)
            for db, role in ((independent, "reviewer"), (local, "distribution")):
                db.execute("UPDATE observer_register SET body=?,checksum=?",
                           _row(pair, role, pause_id, updated, report))


def advance(path, reviewer, pause_store, pause_id, number, prior, digest):
    def commit(history):
        if (number != len(history) + 1 or history[-1] != prior or number > LIMIT
                or not DIGEST.fullmatch(digest) or digest in history):
            raise ValueError("unexpected successor")
        return [*history, digest], None
    _paired(path, reviewer, pause_store, pause_id, commit)


def pause(path, reviewer, pause_store, pause_id, report):
    # The signed pair can surface after the reviewer advanced past its parent.
    def commit(history):
        previous = report["revision"] - 2
        if (report["result"] not in ("signed-disagreement", "same-statement")
                or not 0 <= previous < len(history) or history[previous] != report["previousSha256"]):
            raise ValueError("no conflicting pair on this chain")
        return history, report
    _paired(path, reviewer, pause_store, pause_id, commit)


def check_current(path, reviewer, pause_store, pause_id, number, digest, *, on_match=None):
    def check(history):
        if number != len(history) or digest != history[-1]:
            raise ValueError("stale register")
        if on_match is not None:
            on_match()
    _paired(path, reviewer, pause_store, pause_id, check, reader=True)


def distribute(path, reviewer, pause_store, pause_id, number, output, approval):
    # Match the bytes we will actually publish against both registers.
    digest = hashlib.sha256(approval).hexdigest()
    check_current(path, reviewer, pause_store, pause_id, number, digest, on_match=lambda: publish(output, approval))
