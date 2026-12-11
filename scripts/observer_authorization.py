#!/usr/bin/env python3
"""Offline office approval and distribution of a test-election observer notice."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from kit_attest import _json, _read, _ssh, signature_key
from observer_history import DIGEST, MAX_PUBLIC_KEY, check_notice, observer_code, publish, regular

NAMESPACE = "safevote-observer-authorization-v1"
MAX_REVISION = 2**53 - 1


def revision(text):
    if not re.fullmatch(r"0|[1-9][0-9]{0,15}", text) or int(text) > MAX_REVISION:
        raise ValueError("invalid revision")
    return int(text)


def snapshot(directory, name, source, limit):
    # Reuse the existing path-based checks on the exact bytes to be signed
    # and handed out. Never reopen an external notice after checking it.
    data = _read(regular(source), limit)
    path = directory / name
    path.write_bytes(data)
    return path, data


def checked(args, directory):
    signing = args.operation == "approve"
    number = revision(args.prior_revision) + 1 if signing else revision(args.current_revision)
    if not 1 <= number <= MAX_REVISION:
        raise ValueError("out of range")

    observer, observer_bytes = snapshot(directory, "observer.pub", args.observer_key, MAX_PUBLIC_KEY)
    office, office_bytes = snapshot(directory, "office.pub", args.office_key, MAX_PUBLIC_KEY)
    notice, data = snapshot(directory, "notice.json", args.notice, 1024)
    check_notice(args.definition, args.election, args.identity, args.source,
                 observer, notice, args.bundle)
    # Apply the same single-key parser to the office key. Keep only the
    # algorithm and key blob of the two validated public keys, never comments.
    observer_code(args.identity, args.source, office)
    observer_key = b" ".join(observer_bytes.split()[:2])
    office_key = b" ".join(office_bytes.split()[:2])
    if observer_key == office_key:
        raise ValueError("separate keys required")
    policy = directory / "office.allowed"
    policy.write_bytes(f'office namespaces="{NAMESPACE}" '.encode("ascii") + office_key + b"\n")

    # The notice string includes its final LF and all four scope fields.
    statement = dict(format=NAMESPACE, revision=number, notice=data.decode("ascii"),
                     observerKey=observer_key.decode("ascii"), officeKey=office_key.decode("ascii"))
    message = _json(statement)
    if signing:
        signature = _ssh("sign", message, "-f", regular(args.signing_key),
                         namespace=NAMESPACE).decode("ascii")
        approval = _json(dict(statement, signature=signature))
    else:
        approval = _read(regular(args.authorization), 8192)
        if (not DIGEST.fullmatch(args.current_digest)
                or hashlib.sha256(approval).hexdigest() != args.current_digest):
            raise ValueError("not the current authorization")
        record = json.loads(approval)
        signature = record.get("signature") if isinstance(record, dict) else None
        if not isinstance(signature, str) or approval != _json(dict(statement, signature=signature)):
            raise ValueError("unexpected authorization")
    signer = signature_key(message, signature, namespace=NAMESPACE, identity="office", policy=policy)
    if signer != office_key + b"\n":
        raise ValueError("wrong office key")
    return number, approval if signing else data


def main(argv):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    operations = parser.add_subparsers(dest="operation", required=True)
    approve = operations.add_parser("approve", allow_abbrev=False)
    distribute = operations.add_parser("distribute", allow_abbrev=False)
    for command in (approve, distribute):
        for field in ("definition", "election", "identity", "source", "observer_key",
                      "notice", "bundle", "office_key"):
            command.add_argument(field)
    approve.add_argument("--prior-revision", required=True, help="last issued revision, initially 0")
    approve.add_argument("--signing-key", required=True)
    distribute.add_argument("--current-revision", required=True)
    distribute.add_argument("--current-digest", required=True, help="independently pinned approval SHA-256")
    distribute.add_argument("--authorization", required=True)
    for command in (approve, distribute):
        command.add_argument("--output", required=True)
    args = parser.parse_args(argv)
    try:
        with tempfile.TemporaryDirectory() as tmp:
            number, output = checked(args, Path(tmp))
        publish(args.output, output)
    except (OSError, ValueError, RecursionError, subprocess.SubprocessError):
        print("Could not authorize observer notice.", file=sys.stderr)
        return 1
    if args.operation == "approve":
        print(f"Approved revision {number} with SHA-256 {hashlib.sha256(output).hexdigest()}.")
    else:
        print(f"Checked distribution copy for revision {number}.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
