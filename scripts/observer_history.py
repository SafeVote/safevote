#!/usr/bin/env python3
"""Authenticate an observer's exact test history separately from its election signatures."""
import base64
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
MAX_PUBLIC_KEY = 8192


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


def check_observer(identity, source):
    if (not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9@._+-]{0,254}", identity)
            or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}", source)):
        raise ValueError("invalid observer")


def observer_code(identity, source, public_key):
    """Use a single independently supplied OpenSSH public key, ignoring its comment."""
    check_observer(identity, source)
    raw = _read(regular(public_key), MAX_PUBLIC_KEY)
    match = re.fullmatch(
        rb"ssh-ed25519[ \t]+([A-Za-z0-9+/]{68})(?:[ \t]+[^\x00-\x1f\x7f]*)?\r?\n?", raw)
    if not match:
        raise ValueError("expected one Ed25519 public key")
    blob = base64.b64decode(match[1], validate=True)
    # Two SSH strings: algorithm name, then the 32 public key bytes.
    if blob[:-32] != b"\0\0\0\x0bssh-ed25519\0\0\0\x20":
        raise ValueError("invalid Ed25519 public key")
    scope = b"\0".join(field.encode("ascii") for field in (NAMESPACE, identity, source))
    return hashlib.sha256(scope + b"\0" + blob[-32:]).hexdigest()


def notice_fields(pin, code, identity, source, public_key):
    """Derive the notice only from the election office's trusted inputs."""
    if not DIGEST.fullmatch(pin) or not DIGEST.fullmatch(code):
        raise ValueError("invalid expected scope")
    return dict(format="safevote-observer-notice-v1", mode="test", definition=pin,
                election=code, identity=identity, source=source,
                observerCode=observer_code(identity, source, public_key))


def check_notice(pin, code, identity, source, public_key, notice_path, bundle_path):
    """Check a distribution copy and a signed sample without writing either."""
    expected = notice_fields(pin, code, identity, source, public_key)
    if _read(regular(notice_path), 1024) != _json(expected):
        raise ValueError("unexpected notice")
    bundle = _read(regular(bundle_path), 8 + MAX_ATTESTATION + MAX_HISTORY)
    # Lean checks the signed labels and actual signer against this independent
    # code, and the signed history against both election pins.
    reply = subprocess.run(
        [VERIFIER, "verify-observer-history", "test", pin, code],
        input=bytes.fromhex(expected["observerCode"]) + bundle, env={},
        capture_output=True, timeout=120, check=True,
    )
    if reply.stderr or reply.stdout != b'{"check":"authenticated"}\n':
        raise ValueError("unexpected verifier output")


def handoff(operation, pin, code, identity, source, allowed_signers, history_path, *args):
    check_observer(identity, source)
    if not DIGEST.fullmatch(pin) or not DIGEST.fullmatch(code):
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
    if operation != "sign" and raw != envelope:
        raise ValueError("unexpected statement")
    signature_key(message, signature, namespace=NAMESPACE, identity=identity, policy=policy)
    if operation == "bundle":
        # Publish the exact verified snapshots, without reopening either input.
        publish(output, b"SVJ1" + len(raw).to_bytes(4, "big") + raw + history)
    else:
        publish(output, envelope if operation == "sign" else history)
    return collected


def main(args):
    arity = {"sign": 10, "verify": 9, "bundle": 9, "code": 4, "notice": 7, "check-notice": 8}
    if not args or len(args) != arity.get(args[0]):
        print("Usage: python3 scripts/observer_history.py code IDENTITY SOURCE PUBLIC_KEY\n"
              "       python3 scripts/observer_history.py notice PIN CODE IDENTITY SOURCE PUBLIC_KEY OUTPUT\n"
              "       python3 scripts/observer_history.py check-notice PIN CODE IDENTITY SOURCE "
              "PUBLIC_KEY NOTICE BUNDLE\n"
              "       python3 scripts/observer_history.py sign PIN CODE IDENTITY SOURCE "
              "ALLOWED_SIGNERS HISTORY COLLECTED_AT SIGNING_KEY ATTESTATION\n"
              "       python3 scripts/observer_history.py {verify,bundle} PIN CODE IDENTITY SOURCE "
              "ALLOWED_SIGNERS HISTORY ATTESTATION OUTPUT", file=sys.stderr)
        return 2
    try:
        if args[0] == "code":
            print(observer_code(*args[1:]))
            return 0
        if args[0] == "notice":
            publish(args[-1], _json(notice_fields(*args[1:-1])))
            print("Created observer notice.")
            return 0
        if args[0] == "check-notice":
            check_notice(*args[1:])
            print("Verified observer notice and signed history.")
            return 0
        collected = handoff(*args)
    except (OSError, ValueError, RecursionError, subprocess.SubprocessError):
        print("Could not authenticate observer history.", file=sys.stderr)
        return 1
    if args[0] == "sign":
        print("Signed observer history.")
    elif args[0] == "bundle":
        print(f"Bundled observer history collected at {collected}.")
    else:
        print(f"Verified observer history collected at {collected}.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
