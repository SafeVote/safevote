"""Private SQLite files shared by the office registers and stop authority."""

from contextlib import closing, contextmanager
import os
from pathlib import Path
import sqlite3
import stat


def _private(path):
    info = path.lstat()
    parent = path.parent.lstat()
    if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1
            or not stat.S_ISDIR(parent.st_mode)
            or any(st.st_uid != os.getuid() or st.st_mode & 0o077 for st in (info, parent))):
        raise ValueError("expected private register")
    return info.st_dev, info.st_ino


@contextmanager
def locked_store(path, schema, *, write, exclusive=False):
    """Hold the same private file from the first read through completion."""
    path = Path(path).absolute()
    identity = _private(path)
    uri = path.as_uri() + ("?mode=rw" if write else "?mode=ro")
    with closing(sqlite3.connect(uri, uri=True, isolation_level=None)) as db, db:
        db.execute("PRAGMA trusted_schema=OFF")
        if write:
            db.execute("PRAGMA synchronous=FULL")
            db.execute("BEGIN EXCLUSIVE" if exclusive else "BEGIN IMMEDIATE")
        else:
            db.execute("BEGIN")
        # WAL would permit a committed stop during an outstanding handout.
        actual = db.execute("SELECT sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' LIMIT 2")
        if (actual.fetchall() != [(schema,)]
                or db.execute("PRAGMA journal_mode").fetchone() != ("delete",)
                or _private(path) != identity):
            raise ValueError("unsafe observer store")
        yield db
        if _private(path) != identity:
            raise ValueError("observer store changed")
