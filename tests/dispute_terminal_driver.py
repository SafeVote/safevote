"""Drive the offline reader in a real terminal and check its private prompts."""
import errno
import os
from pathlib import Path
import pty
import select
import subprocess
import sys
import termios


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts/check-admission-dispute.py"


def read_report(test, data, admission, sources, flags=()):
    master, slave = pty.openpty()
    test.addCleanup(os.close, master)
    args = [sys.executable, str(SCRIPT), data["pin"], data["code"], *flags]
    try:
        proc = subprocess.Popen(args, stdin=slave, stderr=slave, stdout=subprocess.PIPE,
                                start_new_session=True)
    finally:
        os.close(slave)
    try:
        prompts = [(b"entry is 0): ", data["position"]), (b"hex digits): ", data["tracker"]),
                   (b"revision: ", data["revision"]), (b"SVA1: ", admission), *sources]
        transcript = bytearray()
        offset = 0
        for label, value in prompts:
            while label not in transcript[offset:]:
                test.assertTrue(select.select([master], [], [], 15)[0], "missing prompt")
                part = os.read(master, 4096)
                test.assertTrue(part, "terminal closed before prompt")
                transcript.extend(part)
            offset = transcript.index(label, offset) + len(label)
            test.assertFalse(termios.tcgetattr(master)[3] & termios.ECHO)
            os.write(master, (str(value) + "\n").encode())
        proc.wait(timeout=60)
        while select.select([master], [], [], 0)[0]:
            try:
                part = os.read(master, 4096)
            except OSError as error:
                if error.errno == errno.EIO:  # Linux PTY EOF
                    break
                raise
            if not part:
                break
            transcript.extend(part)
        for secret in [data["tracker"], str(admission), *(str(value) for _, value in sources)]:
            if secret:
                test.assertNotIn(secret.encode(), transcript)
        return proc.returncode, proc.stdout.read()
    finally:
        proc.kill()
        proc.wait()
        proc.stdout.close()
