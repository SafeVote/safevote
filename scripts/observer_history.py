#!/usr/bin/env python3
"""Authenticate an observer's exact test history separately from its election signatures."""
import base64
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
from kit_attest import _read, _ssh, signature_key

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


def core(operation, args, fields, limit):
    packet = b"".join(len(data).to_bytes(4, "big") + data for data in fields)
    reply = subprocess.run(
        [VERIFIER, "observer-handoff", operation, *args], input=packet, env={},
        capture_output=True, timeout=120, check=True,
    )
    if reply.stderr or not 0 < len(reply.stdout) <= limit:
        raise ValueError("unexpected verifier output")
    return reply.stdout


def public_bytes(raw):
    """Read the platform's Ed25519 public key, ignoring its comment."""
    match = re.fullmatch(
        rb"ssh-ed25519[ \t]+([A-Za-z0-9+/]{68})(?:[ \t]+[^\x00-\x1f\x7f]*)?\r?\n?", raw)
    if not match:
        raise ValueError("expected one Ed25519 public key")
    blob = base64.b64decode(match[1], validate=True)
    # Two SSH strings: algorithm name, then the 32 public key bytes.
    if blob[:-32] != b"\0\0\0\x0bssh-ed25519\0\0\0\x20":
        raise ValueError("invalid Ed25519 public key")
    return blob[-32:]


def trust(identity, source, key):
    code = core("code", [], [identity.encode("ascii"), source.encode("ascii"), key], 64)
    if not DIGEST.fullmatch(code.decode("ascii")):
        raise ValueError("unexpected observer code")
    return code.decode("ascii")


def observer_code(identity, source, public_key):
    return trust(identity, source, public_bytes(_read(regular(public_key), MAX_PUBLIC_KEY)))


def notice(pin, code, identity, source, public_key):
    key = public_bytes(_read(regular(public_key), MAX_PUBLIC_KEY))
    return core("notice", ["test", pin, code],
                [identity.encode("ascii"), source.encode("ascii"), key], 1024)


def notice_fields(pin, code, identity, source, public_key):
    return json.loads(notice(pin, code, identity, source, public_key))


def check_notice(pin, code, identity, source, public_key, notice_path, bundle_path):
    """Check a distribution copy and a signed sample without writing either."""
    expected = notice(pin, code, identity, source, public_key)
    if _read(regular(notice_path), 1024) != expected:
        raise ValueError("unexpected notice")
    bundle = _read(regular(bundle_path), 8 + MAX_ATTESTATION + MAX_HISTORY)
    # Lean checks the signed labels and actual signer against this independent
    # code, and the signed history against both election pins.
    reply = subprocess.run(
        [VERIFIER, "verify-observer-history", "test", pin, code],
        input=bytes.fromhex(json.loads(expected)["observerCode"]) + bundle, env={},
        capture_output=True, timeout=120, check=True,
    )
    if reply.stderr or reply.stdout != b'{"check":"authenticated"}\n':
        raise ValueError("unexpected verifier output")


def handoff(operation, pin, code, identity, source, allowed_signers, history_path, *args):
    if not DIGEST.fullmatch(pin) or not DIGEST.fullmatch(code):
        raise ValueError("invalid expected scope")
    policy = regular(allowed_signers)
    history = _read(regular(history_path), MAX_HISTORY)
    raw = b""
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

    if not isinstance(collected, str):
        raise ValueError("invalid UTC time")
    scope = ["test", pin, code]
    message = core("prepare", scope,
                   [identity.encode("ascii"), source.encode("ascii"), collected.encode("ascii"),
                    history], 2048)
    if operation == "sign":
        signature = _ssh("sign", message, "-f", regular(key), namespace=NAMESPACE).decode("ascii")
    # OpenSSH enforces the local policy and returns the key that satisfied it.
    public = signature_key(message, signature, namespace=NAMESPACE, identity=identity, policy=policy)
    pinned = bytes.fromhex(trust(identity, source, public_bytes(public)))
    result = core(operation, scope, [pinned, message, signature.encode("ascii"), raw, history],
                  8 + MAX_ATTESTATION)
    if operation == "verify":
        if result != b"ok\n":
            raise ValueError("unexpected verifier output")
        result = history
    elif operation == "bundle":
        # Join the verified prefix to the exact snapshot passed to Lean.
        result += history
    publish(output, result)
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
            publish(args[-1], notice(*args[1:-1]))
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
