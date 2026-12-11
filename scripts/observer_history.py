#!/usr/bin/env python3
"""Authenticate an observer's exact test history separately from its election signatures."""
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from kit_attest import _json, _read, _ssh, signature_key

NAMESPACE = "safevote-observer-history-v1"
VERIFIER = HERE.parent / ".lake/build/bin/safevote"
DIGEST = re.compile(r"[0-9a-f]{64}")
MAX_HISTORY = 16 * 1024 * 1024
MAX_ATTESTATION = 8192


def regular(name):
    path = Path(name)
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise ValueError("expected a regular file without links")
    return path


def publish(output, data):
    """Link the complete private file into place, never replacing a destination."""
    parent, name = os.path.split(output)
    directory = os.open(parent or ".", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        info = os.fstat(directory)
        if not name or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise ValueError("expected private output directory")
        temporary = ".observer-" + secrets.token_hex(16)
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=directory)
        try:
            with os.fdopen(fd, "wb") as stream:
                os.fchmod(fd, 0o600)
                stream.write(data)
                stream.flush()
                os.fsync(fd)
            os.link(temporary, name, src_dir_fd=directory, dst_dir_fd=directory)
        finally:
            os.unlink(temporary, dir_fd=directory)
        os.fsync(directory)
    finally:
        os.close(directory)


def checked_head(pin, code, history):
    # This bounded reply uses AdmissionReport.verify without returning trackers.
    reply = subprocess.run(
        [VERIFIER, "verify-window", "test", pin, code], input=history, env={},
        capture_output=True, timeout=120, check=True,
    )
    if reply.stderr or len(reply.stdout) > 512:
        raise ValueError("unexpected verifier output")
    head = json.loads(reply.stdout)
    if (not isinstance(head, dict) or set(head) != {"size", "root", "window"}
            or type(head["size"]) is not int or not 1 <= head["size"] <= 256
            or not isinstance(head["root"], str) or not DIGEST.fullmatch(head["root"])):
        raise ValueError("invalid checkpoint")
    return head["size"], head["root"]


def handoff(operation, pin, code, identity, source, allowed_signers, history_path, *args):
    if (not DIGEST.fullmatch(pin) or not DIGEST.fullmatch(code)
            or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9@._+-]{0,254}", identity)
            or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}", source)):
        raise ValueError("invalid expected scope")
    policy = regular(allowed_signers)
    history = _read(regular(history_path), MAX_HISTORY)
    if operation == "sign":
        collected, key, output = args
    else:
        attestation, output = args
        raw = _read(regular(attestation), MAX_ATTESTATION)
        record = json.loads(raw)
        if not isinstance(record, dict) or not isinstance(record.get("signature"), str):
            raise ValueError("invalid attestation")
        collected = record.get("collectedAt")
        signature = record["signature"]

    # This is the observer's claim, never a freshness check or a clock input.
    if not isinstance(collected, str) or not re.fullmatch(
            r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z", collected):
        raise ValueError("invalid UTC time")
    datetime.strptime(collected, "%Y-%m-%dT%H:%M:%SZ")
    size, root = checked_head(pin, code, history)
    statement = dict(format=NAMESPACE, mode="test", definition=pin, election=code,
                     identity=identity, source=source, collectedAt=collected, size=size,
                     root=root, bytes=len(history), sha256=hashlib.sha256(history).hexdigest())
    message = _json(statement)
    if operation == "sign":
        signature = _ssh("sign", message, "-f", regular(key), namespace=NAMESPACE).decode("ascii")
    envelope = _json(dict(statement, signature=signature))
    # Rebuild from the caller's trusted scope and the exact bytes Lean checked.
    # This also excludes extra fields, duplicate keys and alternative encodings.
    if operation == "verify" and raw != envelope:
        raise ValueError("unexpected statement")
    signature_key(message, signature, namespace=NAMESPACE, identity=identity, policy=policy)
    publish(output, envelope if operation == "sign" else history)
    return collected


def main(args):
    if not args or len(args) != {"sign": 10, "verify": 9}.get(args[0]):
        print("Usage: python3 scripts/observer_history.py sign PIN CODE IDENTITY SOURCE "
              "ALLOWED_SIGNERS HISTORY COLLECTED_AT SIGNING_KEY ATTESTATION\n"
              "       python3 scripts/observer_history.py verify PIN CODE IDENTITY SOURCE "
              "ALLOWED_SIGNERS HISTORY ATTESTATION OUTPUT", file=sys.stderr)
        return 2
    try:
        collected = handoff(*args)
    except (OSError, ValueError, RecursionError, subprocess.SubprocessError):
        print("Could not authenticate observer history.", file=sys.stderr)
        return 1
    if args[0] == "sign":
        print("Signed observer history.")
    else:
        print(f"Verified observer history collected at {collected}.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
