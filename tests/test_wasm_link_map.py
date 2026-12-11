"""Local map selection when a reactor is rebuilt or installation stops."""

import hashlib
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch


install = runpy.run_path(str(Path(__file__).resolve().parents[1] / "wasm/build.py"))["install"]


class LinkMapTests(unittest.TestCase):
    @patch("builtins.print")
    def test_rebuild(self, _output):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            build = root / "wasm"
            build.mkdir()
            maps = root / "wasm-maps"
            source = root / "draft.wasm"
            artifact = build / source.name
            link_map = root / "reactor.map"

            def current_map():
                digest = hashlib.sha256(artifact.read_bytes()).hexdigest()
                return maps / f"{artifact.name}.{digest}.map"

            source.write_bytes(b"first")
            install(build, source)
            self.assertFalse(maps.exists())

            source.write_bytes(b"second")
            link_map.write_bytes(b"second map")
            install(build, source, link_map)
            self.assertEqual(current_map().read_bytes(), b"second map")
            self.assertEqual(list(build.iterdir()), [artifact])

            # Interrupt after publishing the new map but before installing its module.
            replace = Path.replace

            def interrupt(path, dest):
                if path == source:
                    raise InterruptedError
                return replace(path, dest)

            source.write_bytes(b"third")
            link_map.write_bytes(b"third map")
            with patch.object(Path, "replace", interrupt), self.assertRaises(InterruptedError):
                install(build, source, link_map)
            self.assertFalse(link_map.exists())
            self.assertEqual(artifact.read_bytes(), b"second")
            self.assertEqual(current_map().read_bytes(), b"second map")

            source.write_bytes(b"fourth")
            install(build, source)
            self.assertFalse(current_map().exists())


if __name__ == "__main__":
    unittest.main()
