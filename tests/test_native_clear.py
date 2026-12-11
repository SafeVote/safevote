"""Run live-storage release checks against the built native runtime."""
from pathlib import Path
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parents[1]


def run(build: Path) -> None:
    prefix = Path(subprocess.check_output(["lean", "--print-prefix"], text=True).strip())
    with tempfile.TemporaryDirectory() as folder:
        test = Path(folder, "native-clear")
        subprocess.run([
            "cc", "-std=c11", "-O2", "-pthread", "-I", prefix / "include",
            ROOT / "tests/test_native_clear.c", "-L", build, "-lsafevote", "-lleanshared",
            "-Wl,-rpath," + str(build), "-o", test,
        ], check=True)
        subprocess.run([test], check=True, timeout=60)
    print("Native release checks passed for private inputs, shared arrays, handles and replies.")


if __name__ == "__main__":
    run(ROOT / "build")
