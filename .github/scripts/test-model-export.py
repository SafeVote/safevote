import hashlib
import importlib.util
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("exporter", Path(__file__).with_name("model-export.py"))
tools = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tools)


class Export(unittest.TestCase):
    def test_asset_digests(self):
        for system, machine in tools.RUNTIMES:
            with patch.object(tools.platform, "system", return_value=system), \
                 patch.object(tools.platform, "machine", return_value=machine):
                for name, _, digest in tools.assets():
                    self.assertRegex(digest, r"^[a-f0-9]{64}$")
                    with self.assertRaisesRegex(ValueError, "Wrong SHA-256"):
                        tools.check(io.BytesIO(b"substitute"), name, digest)
        data = b"retained archive"
        tools.check(io.BytesIO(data), "fixture", hashlib.sha256(data).hexdigest())

    def test_private_linux_loopback(self):
        with patch.object(tools.platform, "system", return_value="Linux"), \
             patch.object(tools.socket, "if_nameindex", return_value=[(1, "lo"), (2, "eth0")]), \
             self.assertRaisesRegex(ValueError, "private network namespace"):
            tools.compare(None, None, None)

    def test_exact_export(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            expected = base / "expected"
            module = b"---- MODULE witness ----\n====\n"
            expected.write_bytes(module)
            tools.compare_output(b"Starting compiler\n" + module, base / "match", expected)
            self.assertEqual((base / "match").read_bytes(), module)
            with self.assertRaisesRegex(ValueError, "differs"):
                tools.compare_output(module.rstrip(), base / "different", expected)
            self.assertEqual((base / "different").read_bytes(), module.rstrip())
            for invalid in (b"", module + module):
                with self.assertRaisesRegex(ValueError, "one exported"):
                    tools.compare_output(invalid, base / "invalid", expected)
            self.assertFalse((base / "invalid").exists())


if __name__ == "__main__":
    unittest.main()
