"""Exercise the private-only candidate selector without mutating either build."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
EXT = ".dylib" if sys.platform == "darwin" else ".so"
LIB = "libsafevote" + EXT
RUNTIME = "libleanshared" + EXT


class CandidateSelection(unittest.TestCase):
    def test_private_pair(self):
        # No default at this location. The signed driver must load the moved
        # pair even if a developer's shell favors the ordinary build.
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "standalone poll"
            runner = root / "scripts/check-draft-clients.sh"
            runner.parent.mkdir(parents=True)
            shutil.copy(ROOT / "scripts" / runner.name, runner)
            for name in ("tests", "clients"):
                (root / name).symlink_to(ROOT / name, target_is_directory=True)
            pair = root / "build/native-hacl"
            pair.mkdir(parents=True)
            for name in (LIB, RUNTIME):
                source = ROOT / "build/native-hacl" / name
                self.assertFalse(source.parent.is_symlink() or source.is_symlink())
                shutil.copyfile(source, pair / name)
            env = dict(os.environ, LD_LIBRARY_PATH=str(ROOT / "build"),
                       DYLD_LIBRARY_PATH=str(ROOT / "build"), PYTHONDONTWRITEBYTECODE="1")
            # The signed fixture driver uses Python assertions.
            env.pop("PYTHONOPTIMIZE", None)

            def run():
                return subprocess.run([runner, "--private-hacl", "python"], cwd=root,
                                      env=env, capture_output=True, timeout=180)

            def refused(reason):
                result = run()
                self.assertEqual(result.returncode, 1, result.stderr)
                self.assertEqual(result.stdout, b"")
                self.assertIn(reason, result.stderr)

            missing = b"Build the private HACL* candidate"
            for name in (LIB, RUNTIME):
                saved = root / name
                path = pair / name
                path.rename(saved)
                refused(missing)
                path.symlink_to(saved)
                refused(missing)
                path.unlink()
                saved.rename(path)
            target = pair.rename(root / "pair")
            pair.symlink_to(target, target_is_directory=True)
            refused(missing)
            pair.unlink()
            target.rename(pair)

            # The ordinary library would pass the exact same ballot vectors.
            saved = (pair / LIB).rename(root / LIB)
            shutil.copyfile(ROOT / "build" / LIB, pair / LIB)
            refused(b"Expected the private-only 64-bit HACL* candidate")
            saved.replace(pair / LIB)
            result = run()
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stdout, b"Passed private test session in python\n")


if __name__ == "__main__":
    unittest.main()
