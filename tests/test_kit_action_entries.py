"""Check the restored GitHub action metadata without executing JavaScript."""
import hashlib
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from kit_action_entries import entries


class ActionEntriesTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tree = Path(tmp.name)
        self.write("package.json", b'{"version":"6.1.0"}')
        self.write("LICENSE", b"upstream license")
        for name in ("index.js", "init.js", "save/index.js"):
            self.write("dist/" + name, name.encode())

    def write(self, name, content):
        target = self.tree / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
        return target

    def record(self, relative):
        return {"path": relative,
                "sha256": hashlib.sha256((self.tree / relative).read_bytes()).hexdigest()}

    def test_all_lifecycle_files_and_original_manifest_bytes(self):
        self.write("package-lock.json", b'{"lockfileVersion":3}')
        self.write("action.yml", b"name: 'Setup'\r\nruns:\r\n  using: node24\r\n"
                   b"  pre: dist/init.js\r\n  main: 'dist/index.js'\r\n"
                   b'  post: "dist/save/index.js"\r\n  post-if: success()\r\n')
        self.assertEqual(entries(self.tree, ""), {
            "runtime": "node24", "version": "6.1.0", "manifest": self.record("action.yml"),
            "entrypoints": {key: self.record("dist/" + path) for key, path in
                            (("pre", "init.js"), ("main", "index.js"), ("post", "save/index.js"))},
            "license": self.record("LICENSE"), "package": self.record("package.json"),
            "lock": self.record("package-lock.json")})

    def test_cache_subactions_share_the_root_package(self):
        for subpath in ("restore", "save"):
            self.write(subpath + "/action.yml", b"inputs:\n  main:\n    default: ignored\n"
                       b"runs:\n  using: 'node24'\n  main: '../dist/index.js'\n"
                       b"branding:\n  color: purple\n")
            data = entries(self.tree, subpath)
            self.assertEqual(data["manifest"], self.record(subpath + "/action.yml"))
            self.assertEqual(data["entrypoints"], {"main": self.record("dist/index.js")})
            self.assertEqual(data["package"], self.record("package.json"))
            self.assertIsNone(data["lock"])

    def test_reject_unsupported_dispatch(self):
        for block in ("  using: docker\n  image: Dockerfile", "  using: composite\n  steps: []",
                      "  using: node24", "  using: node24\n  main: &ref dist/index.js",
                      "  using: node24\n  main: dist/index.js\n  main: dist/init.js",
                      "  using: node24\n  main: ../x.js", "  using: node24\n  main: /tmp/x.js"):
            with self.subTest(block=block):
                self.write("action.yml", ("runs:\n" + block + "\n").encode())
                with self.assertRaises(ValueError):
                    entries(self.tree, "")

    def test_reject_missing_inputs_and_symlinked_directory(self):
        self.write("action.yml", b"runs:\n  using: node24\n  main: dist/index.js\n")
        for name in ("dist/index.js", "LICENSE", "package.json"):
            with self.subTest(name=name):
                target = self.tree / name
                contents = target.read_bytes()
                target.unlink()
                with self.assertRaises(FileNotFoundError):
                    entries(self.tree, "")
                self.write(name, contents)
        (self.tree / "dist").rename(self.tree / "other")
        (self.tree / "dist").symlink_to(self.tree / "other", target_is_directory=True)
        with self.assertRaises(ValueError):
            entries(self.tree, "")


if __name__ == "__main__":
    unittest.main()
