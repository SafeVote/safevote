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


def packet(prompt):
    path = getpass.getpass(prompt)
    # O_NONBLOCK lets fstat reject a FIFO without waiting for a writer.
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NONBLOCK), "rb") as source:
        info = os.fstat(source.fileno())
        if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= LIMIT:
            raise ValueError
        data = source.read(info.st_size + 1)
        if len(data) != info.st_size:
            raise ValueError
        return data


def verify(args, fields):
    with subprocess.Popen([str(VERIFIER), "verify-admission-dispute", "test", *args],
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
    if (len(args) not in (2, 3) or args[2:] not in ([], ["--private"])
            or not all(re.fullmatch(r"[0-9a-f]{64}", pin) for pin in args[:2])):
        sys.exit("Usage: python3 scripts/check-admission-dispute.py PIN CODE [--private]")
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
            final = packet("Path to the final SVT1: ")
            return verify(args, (position, bytes.fromhex(tracker), revision,
                                 struct.pack(">I", len(admission)), admission, final))
        except (ValueError, OverflowError, OSError, EOFError, KeyboardInterrupt,
                getpass.GetPassWarning):
            sys.exit("Could not complete the check. Check the terminal, inputs and verifier.")


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
