"""Run the private Format 2 admission comparison from a local terminal."""
import getpass
import os
from pathlib import Path
import re
import stat
import struct
import subprocess
import sys
import warnings


VERIFIER = Path(__file__).resolve().parents[1] / ".lake/build/bin/safevote"
LIMIT = 16 * 1024 * 1024


def word(prompt):
    value = getpass.getpass(prompt)
    if not re.fullmatch(r"[0-9]{1,10}", value):
        raise ValueError
    return int(value).to_bytes(4, "big")


class Oversize(ValueError):
    pass


def read_packet(path):
    # O_NONBLOCK lets fstat reject a FIFO without waiting for a writer.
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NONBLOCK), "rb") as source:
        info = os.fstat(source.fileno())
        if not stat.S_ISREG(info.st_mode):
            raise ValueError
        if info.st_size > LIMIT:
            raise Oversize
        data = source.read(info.st_size + 1)
        if len(data) != info.st_size:
            raise ValueError
        return data


def packet(prompt):
    data = read_packet(getpass.getpass(prompt))
    if not data:
        raise ValueError
    return data


def optional_source(label):
    path = getpass.getpass(f"Path to {label} SVT1 (blank if unavailable): ")
    if path:
        try:
            data = read_packet(path)
            return (b"\x01", struct.pack(">I", len(data)), data)
        except Oversize:
            print(f"The {label} source exceeds 16 MiB and is unavailable.", file=sys.stderr)
        except (OSError, ValueError):
            print(f"The {label} source could not be read and is unavailable.", file=sys.stderr)
    return (b"\x00",)


def verify(args, fields, two_sources=False):
    command = "verify-admission-dispute-sources" if two_sources else "verify-admission-dispute"
    with subprocess.Popen([str(VERIFIER), command, "test", *args],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL) as child:
        # A short write or early pipe closure invalidates this run. Only forward
        # the verifier's reply after the complete request was delivered.
        with child.stdin as stream:
            for field in fields:
                if stream.write(field) != len(field):
                    raise OSError
        reply = child.stdout.read(2049)
        if len(reply) > 2048:
            child.kill()
            raise OSError
        status = child.wait()
        if status not in (0, 1) or not reply.endswith(b"\n"):
            raise OSError
        sys.stdout.buffer.write(reply)
        sys.stdout.buffer.flush()
        return status


def main(args):
    flags = args[2:]
    if (len(args) < 2 or flags not in ([], ["--private"], ["--two-sources"],
                                      ["--two-sources", "--private"])
            or not all(re.fullmatch(r"[0-9a-f]{64}", pin) for pin in args[:2])):
        sys.exit("Usage: python3 scripts/check-admission-dispute.py PIN CODE [--two-sources] [--private]")
    two_sources = "--two-sources" in flags
    public_args = args[:2] + (["--private"] if "--private" in flags else [])
    if not sys.stdin.isatty() or not sys.stderr.isatty():
        sys.exit("A private terminal is required.")
    with warnings.catch_warnings():
        # getpass raises this warning before falling back to an echoed read.
        warnings.simplefilter("error", getpass.GetPassWarning)
        try:
            position = word("Ballot log position (first entry is 0): ")
            tracker = getpass.getpass("Tracker (64 lowercase hex digits): ")
            if not re.fullmatch(r"[0-9a-f]{64}", tracker):
                raise ValueError
            revision = word("Ballot revision: ")
            admission = packet("Path to the witnessed SVA1: ")
            fields = (position, bytes.fromhex(tracker), revision,
                      struct.pack(">I", len(admission)), admission)
            if two_sources:
                fields += optional_source("first") + optional_source("second")
            else:
                fields += (packet("Path to the final SVT1: "),)
            return verify(public_args, fields, two_sources)
        except (ValueError, OverflowError, OSError, EOFError, KeyboardInterrupt,
                getpass.GetPassWarning):
            sys.exit("Could not complete the check. Check the terminal, inputs and verifier.")


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
