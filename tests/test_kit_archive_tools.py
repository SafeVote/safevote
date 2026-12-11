"""Check archive-tool input binding and bootstrap order without a full GNU build."""
import hashlib
import io
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import kit_archive_tools as tools


class ArchiveToolsTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.kit = self.root / "kit"
        self.cache = self.root / "download"
        self.work = self.root / "work with spaces"
        for d in (self.kit, self.cache, self.work, self.root / "scripts"):
            d.mkdir()
        pins = []
        for name, version in tools.RELEASES:
            release = f"{name}-{version}"
            data = io.BytesIO()
            with tarfile.open(fileobj=data, mode="w:gz") as archive:
                # An actual shell configure and make exercise the real PATH
                # (including gzip availability while building tar).
                tool = "src/tar" if name == "tar" else "gzip"
                banner = "tar (GNU tar)" if name == "tar" else "gzip"
                configure = '#!/bin/sh\nset -eu\n'
                if name == "tar":
                    configure += 'test "$(gzip --version)" = "gzip 1.15"\n'
                configure += f"mkdir -p src\nprintf '#!/bin/sh\\necho \"{banner} {version}\"\\n' > {tool}\nchmod +x {tool}\n"
                configure += 'printf "all:\\n\\t@true\\n" > Makefile\n'
                entry = tarfile.TarInfo(f"{release}/configure")
                content = configure.encode()
                entry.size = len(content)
                entry.mode = 0o755
                archive.addfile(entry, io.BytesIO(content))
            for suffix, value in ((".tar.gz", data.getvalue()), (".tar.gz.sig", b"test signature")):
                file = release + suffix
                (self.cache / file).write_bytes(value)
                pins.append(f"{hashlib.sha256(value).hexdigest()}  https://ftp.gnu.org/gnu/{name}/{file}\n")
        (self.root / "scripts/kit_archive_tools.sha256").write_text("".join(pins))

    def acquire(self):
        with patch.dict(os.environ, SAFEVOTE_KIT_ARCHIVE_SOURCES=str(self.cache)):
            tools.acquire(self.root, self.kit)

    def test_bootstrap_precedes_host_tools(self):
        self.acquire()
        tools.verify(self.root, self.kit)
        env = tools.prepare(self.root, self.kit, self.work)
        self.assertEqual(env["PATH"].split(os.pathsep)[0], str(self.work / tools.DIRECTORY / "bin"))
        self.assertEqual(subprocess.check_output(["tar", "--version"], env=env, text=True).strip(), "tar (GNU tar) 1.35")

    def test_absent_profile(self):
        self.assertEqual(tools.prepare(self.root, self.kit, self.work), {})

    def test_corrupt_source_or_signature_fails_before_build(self):
        self.acquire()
        for name in ("gzip-1.15.tar.gz", "tar-1.35.tar.gz.sig"):
            path = self.kit / tools.DIRECTORY / name
            original = path.read_bytes()
            path.write_bytes(original + b"x")
            with self.assertRaisesRegex(ValueError, "SHA-256"), patch.object(subprocess, "run") as run:
                tools.prepare(self.root, self.kit, self.work)
            run.assert_not_called()
            path.write_bytes(original)
        bad = self.kit / tools.DIRECTORY / "gzip-1.15.tar.gz"
        bad.unlink()
        bad.symlink_to(self.cache / bad.name)
        with self.assertRaisesRegex(ValueError, "regular"):
            tools.verify(self.root, self.kit)


if __name__ == "__main__":
    unittest.main()
