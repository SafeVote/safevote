"""Exit the real pause command at a transaction boundary, without unwinding."""
from contextlib import contextmanager
import os
from pathlib import Path
import sys
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import observer_authorization
import observer_pause
import observer_register

cut = sys.argv[1]
authority_lock = observer_pause._locked
register_lock = observer_register._locked


@contextmanager
def authority(*args, write):
    with authority_lock(*args, write=write) as state:
        if write and cut == "verified":  # No durable stop yet.
            os._exit(46)
        yield state
        if write and cut == "stopped":  # Interlock synced, SQL not committed.
            os._exit(49)
    if write and cut == "filed":
        os._exit(47)


@contextmanager
def register(path, role, pause_id, reader):
    with register_lock(path, role, pause_id, reader) as state:
        yield state
    if not reader and role == "reviewer" and cut == "copied":
        os._exit(48)


with patch.object(observer_pause, "_locked", authority), patch.object(observer_register, "_locked", register):
    sys.exit(observer_authorization.main(sys.argv[2:]))
