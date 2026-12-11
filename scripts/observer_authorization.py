#!/usr/bin/env python3
"""Offline office approval and distribution of a test-election observer notice."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
import observer_register
from kit_attest import _json, _read, _ssh, signature_key
from observer_history import DIGEST, MAX_PUBLIC_KEY, check_notice, notice_fields, observer_code, publish, regular

NAMESPACE = "safevote-observer-authorization-v1"
MAX_REVISION = 2**53 - 1
COMPARISONS = ("compare", "pause", "check-pause")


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


def statement(number, data, observer_key, office_key, previous):
    if observer_key == office_key:
        raise ValueError("separate keys required")
    fields = dict(format=NAMESPACE, revision=number, notice=data.decode("ascii"),
                  observerKey=observer_key.decode("ascii"), officeKey=office_key.decode("ascii"))
    # Revision one is the externally established root. Every later signature
    # commits to the exact preceding envelope, including its signature and LF.
    if number > 1:
        if not isinstance(previous, str) or not DIGEST.fullmatch(previous):
            raise ValueError("missing predecessor")
        fields["previousSha256"] = previous
    return fields


def read_approval(path, expected=None):
    raw = _read(regular(path), 8192)
    if expected is not None and (not DIGEST.fullmatch(expected)
                                 or hashlib.sha256(raw).hexdigest() != expected):
        raise ValueError("unexpected approval digest")
    record = json.loads(raw)
    if not isinstance(record, dict) or not isinstance(record.get("signature"), str):
        raise ValueError("malformed approval")
    return raw, record


def verify(raw, fields, signature, office_key, policy):
    if raw != _json(dict(fields, signature=signature)):
        raise ValueError("unexpected authorization")
    signer = signature_key(_json(fields), signature, namespace=NAMESPACE,
                           identity="office", policy=policy)
    if signer != office_key + b"\n":
        raise ValueError("wrong office key")


def predecessor(args, directory, number, office_key, policy):
    if number == 1:
        if (args.operation != "approve" or args.prior_authorization is not None
                or args.prior_digest is not None):
            raise ValueError("only an explicit first approval can start a sequence")
        return None
    if not args.prior_authorization or not args.prior_digest:
        raise ValueError("missing prior approval")
    raw, prior = read_approval(args.prior_authorization, args.prior_digest)
    # The observer key can rotate. Reconstruct the old notice for the same
    # election, identity and source under the independently pinned office.
    key = prior.get("observerKey")
    if not isinstance(key, str):
        raise ValueError("missing prior observer key")
    path = directory / "previous.pub"
    key_bytes = key.encode("ascii")
    path.write_bytes(key_bytes)
    old = notice_fields(args.definition, args.election, args.identity, args.source, path)
    fields = statement(number - 1, _json(old), b" ".join(key_bytes.split()[:2]),
                       office_key, prior.get("previousSha256"))
    verify(raw, fields, prior["signature"], office_key, policy)
    return args.prior_digest


def checked(args, directory):
    pinned = args.operation in ("distribute", "initialize", "check-register", "check-copy")
    number = revision(args.current_revision) if pinned else revision(args.prior_revision) + 1
    if not 1 <= number <= MAX_REVISION:
        raise ValueError("out of range")

    # Hold one office key and one verified prior for the entire comparison.
    office, office_bytes = snapshot(directory, "office.pub", args.office_key, MAX_PUBLIC_KEY)
    observer_code(args.identity, args.source, office)
    office_key = b" ".join(office_bytes.split()[:2])
    policy = directory / "office.allowed"
    policy.write_bytes(f'office namespaces="{NAMESPACE}" '.encode("ascii") + office_key + b"\n")
    prior = None if pinned else predecessor(args, directory, number, office_key, policy)

    def candidate(public_key, notice_path, bundle, authorization):
        observer, observer_bytes = snapshot(directory, "observer.pub", public_key, MAX_PUBLIC_KEY)
        notice, data = snapshot(directory, "notice.json", notice_path, 1024)
        check_notice(args.definition, args.election, args.identity, args.source,
                     observer, notice, bundle)
        observer_key = b" ".join(observer_bytes.split()[:2])
        previous = prior
        if args.operation != "approve":
            approval, record = read_approval(authorization, args.current_digest if pinned else None)
            if pinned:
                # The caller already pins this exact approval independently.
                previous = record.get("previousSha256")
        fields = statement(number, data, observer_key, office_key, previous)
        if args.operation == "approve":
            signature = _ssh("sign", _json(fields), "-f", regular(args.signing_key),
                             namespace=NAMESPACE).decode("ascii")
            approval = _json(dict(fields, signature=signature))
        else:
            signature = record["signature"]
        verify(approval, fields, signature, office_key, policy)
        return approval, fields

    if args.operation in COMPARISONS:
        first, left = candidate(*args.first)
        second, right = candidate(*args.second)
        # A different valid SSH encoding can change the next link without
        # changing the signed decision. Samples never enter this comparison.
        if first == second:
            result = "same-approval"
        elif left == right:
            result = "same-statement"
        else:
            result = "signed-disagreement"
        return number, _json(dict(result=result, revision=number, previousSha256=prior,
                                  firstSha256=hashlib.sha256(first).hexdigest(),
                                  secondSha256=hashlib.sha256(second).hexdigest()))

    # The handout is this verified signed file, including its final LF.
    approval, _ = candidate(args.observer_key, args.notice, args.bundle,
                            getattr(args, "authorization", None))
    return number, approval


def main(argv):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    operations = parser.add_subparsers(dest="operation", required=True)
    approve = operations.add_parser("approve", allow_abbrev=False)
    review = operations.add_parser("review", allow_abbrev=False)
    comparisons = tuple(operations.add_parser(name, allow_abbrev=False) for name in COMPARISONS)
    distribute = operations.add_parser("distribute", allow_abbrev=False)
    initialize = operations.add_parser("initialize", allow_abbrev=False)
    advance = operations.add_parser("advance", allow_abbrev=False)
    _, pause, check_pause = comparisons
    check_register = operations.add_parser("check-register", allow_abbrev=False)
    check_copy = operations.add_parser("check-copy", allow_abbrev=False)
    pinned = (distribute, initialize, check_register, check_copy)
    for command in (approve, review, advance, *comparisons, *pinned):
        for field in ("definition", "election", "identity", "source"):
            command.add_argument(field)
        if command not in comparisons:
            for field in ("observer_key", "notice", "bundle"):
                command.add_argument(field)
        command.add_argument("office_key")
    for command in comparisons:
        for side in ("--first", "--second"):
            command.add_argument(side, nargs=4, required=True,
                                 metavar=("OBSERVER_KEY", "NOTICE", "BUNDLE", "APPROVAL"))
    for command in (approve, review, advance, *comparisons):
        command.add_argument("--prior-revision", required=True, help="last trusted revision")
        command.add_argument("--prior-authorization", help="previously verified approval")
        command.add_argument("--prior-digest", help="independently retained approval SHA-256")
    approve.add_argument("--signing-key", required=True)
    for command in (review, advance, *pinned):
        command.add_argument("--authorization", required=True)
    for command in pinned:
        command.add_argument("--current-revision", required=True)
        command.add_argument("--current-digest", required=True, help="independently pinned approval SHA-256")
    for command in (initialize, advance, pause, check_pause, check_register, distribute):
        command.add_argument("--register", required=True)
        command.add_argument("--reviewer", required=True)
        command.add_argument("--pause-store", required=True,
                             help="private pause database with its required .interlock sibling")
        if command is not initialize:
            command.add_argument("--pause-id", required=True, help="independently retained pause ID")
    advance.add_argument("--next-digest", required=True, help="independently reviewed successor SHA-256")
    for command in (approve, distribute):
        command.add_argument("--output", required=True)
    args = parser.parse_args(argv)
    try:
        with tempfile.TemporaryDirectory() as tmp:
            number, output = checked(args, Path(tmp))
        if args.operation in ("advance", "pause", "check-pause", "check-register", "distribute"):
            registers = args.register, args.reviewer, args.pause_store, args.pause_id
        if args.operation in COMPARISONS:
            if args.operation == "pause":
                observer_register.pause(*registers, json.loads(output))
            elif args.operation == "check-pause":
                output = _json(observer_register.check_pause(*registers, json.loads(output)))
            sys.stdout.buffer.write(output)
            return 0
        if args.operation == "initialize":
            pause_id = observer_register.initialize(args.register, args.reviewer, args.pause_store,
                                                    number, args.current_digest)
        elif args.operation == "check-register":
            observer_register.check_current(*registers, number, args.current_digest)
        elif args.operation == "advance":
            if hashlib.sha256(output).hexdigest() != args.next_digest:
                raise ValueError("unexpected successor")
            observer_register.advance(*registers, number, args.prior_digest, args.next_digest)
        elif args.operation == "distribute":
            observer_register.distribute(*registers, number, args.output, output)
        elif args.operation == "approve":
            publish(args.output, output)
    except (OSError, ValueError, RecursionError, sqlite3.Error, subprocess.SubprocessError):
        print("Could not authorize observer notice.", file=sys.stderr)
        return 1
    if args.operation != "distribute":
        action = {"approve": "Approved", "review": "Verified successor",
                  "initialize": "Initialized register at", "advance": "Advanced register to",
                  "check-register": "Register matches",
                  "check-copy": "Verified approval at"}[args.operation]
        print(f"{action} revision {number} with SHA-256 {hashlib.sha256(output).hexdigest()}.")
        if args.operation == "initialize":
            print(f"Pause ID {pause_id}.")
    else:
        print(f"Checked distribution copy for revision {number}.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
