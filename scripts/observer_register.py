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


def _record(db, role, pause_id, expected=None):
    rows = db.execute("SELECT id,substr(body,1,524289),substr(checksum,1,33) "
                      "FROM observer_register LIMIT 2").fetchall()
    if len(rows) != 1 or rows[0][0] != 1:
        raise ValueError("invalid register")
    _, body, checksum = rows[0]
    if (not isinstance(body, bytes) or len(body) > 524288
            or hashlib.sha256(body).digest() != checksum):
        raise ValueError("damaged register")
    data = json.loads(body)
    if not isinstance(data, dict):
        raise ValueError("invalid register")
    # Only check_pause supplies a verified conflict. All normal operations
    # continue to require the exact unpaused representation.
    stop = expected if data.get("pause") is not None else None
    pair = data.get("pair")
    if not isinstance(pair, str) or not DIGEST.fullmatch(pair) or data.get("role") != role:
        raise ValueError("unexpected register identity")
    history = data.get("history")
    if (not isinstance(history, list) or not 1 <= len(history) <= LIMIT
            or not all(isinstance(x, str) and DIGEST.fullmatch(x) for x in history)
            or len(set(history)) != len(history)
            or _row(pair, role, pause_id, history, stop)[0] != body):
        raise ValueError("paused or invalid register")
    return (pair, history), stop is not None


@contextmanager
def _locked(path, role, pause_id, reader):
    with locked_store(path, SCHEMA, write=not reader) as db:
        state, _ = _record(db, role, pause_id)
        yield db, state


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


def _on_chain(history, report):
    # The signed pair can surface after the reviewer advanced past its parent.
    previous = report["revision"] - 2
    if (report["result"] not in ("signed-disagreement", "same-statement")
            or not 0 <= previous < len(history) or history[previous] != report["previousSha256"]):
        raise ValueError("no conflicting pair on this chain")


def check_pause(path, reviewer, pause_store, pause_id, report):
    """Compare one reverified conflict without repairing or granting anything."""
    _separate(path, reviewer, pause_store)
    with locked_store(path, SCHEMA, write=False) as desk:
        state, distributed = _record(desk, "distribution", pause_id, report)
        with locked_store(reviewer, SCHEMA, write=False) as other:
            retained, reviewed = _record(other, "reviewer", pause_id, report)
            if state != retained:
                raise ValueError("registers disagree")
            pair, history = state
            _on_chain(history, report)
            interlock, authority = observer_pause.check_pause(pause_store, pause_id, pair, history[0], report)
    copies = {"interlock": interlock, "pause-store": authority, "reviewer": reviewed, "register": distributed}
    recorded = [name for name, present in copies.items() if present]
    status = "complete" if all(copies.values()) else "partial" if recorded else "no-record"
    return dict(status=status, recordedBy=recorded, revision=report["revision"])


def pause(path, reviewer, pause_store, pause_id, report):
    def commit(history):
        _on_chain(history, report)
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
