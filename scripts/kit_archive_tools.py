"""Build GNU tar and gzip from approved source archives before extracting the kit."""
import hashlib
import io
import os
import platform
from pathlib import Path
import shutil
import subprocess
import tarfile

from kit_inventory import _regular
from kit_toolchain import _pin

DIRECTORY = "archive-tools"
RELEASES = (("gzip", "1.15"), ("tar", "1.35"))


def _files(root, directory):
    if directory.is_symlink() or not directory.is_dir():
        raise ValueError("Expected a regular archive-tools directory")
    pins = root / "scripts/kit_archive_tools.sha256"
    result = {}
    for name, version in RELEASES:
        for extension in (".tar.gz", ".tar.gz.sig"):
            filename = f"{name}-{version}{extension}"
            digest = _pin(pins, f"https://ftp.gnu.org/gnu/{name}/{filename}")
            with _regular(directory / filename) as stream:
                data = stream.read(8 * 1024**2 + 1)
            if len(data) > 8 * 1024**2 or hashlib.sha256(data).hexdigest() != digest:
                raise ValueError(f"Archive bootstrap SHA-256 mismatch for {filename}")
            result[filename] = data
    return result


def acquire(root, kit):
    supplied = os.environ.get("SAFEVOTE_KIT_ARCHIVE_SOURCES")
    if supplied is None:
        return
    if not supplied:
        raise ValueError("Expected SAFEVOTE_KIT_ARCHIVE_SOURCES directory")
    files = _files(root, Path(supplied))
    directory = kit / DIRECTORY
    directory.mkdir()
    for name, data in files.items():
        (directory / name).write_bytes(data)


def _checked(root, kit):
    directory = kit / DIRECTORY
    if not os.path.lexists(directory):
        return {}
    files = _files(root, directory)
    if set(files) != {p.name for p in directory.iterdir()}:
        raise ValueError("Unexpected archive bootstrap input")
    return files


def verify(root, kit):
    _checked(root, kit)


def prepare(root, kit, work):
    files = _checked(root, kit)
    if not files:
        return {}
    stage = work / DIRECTORY
    stage.mkdir(mode=0o700)
    commands = stage / "bin"
    commands.mkdir()
    env = {**os.environ, "PATH": f"{commands}{os.pathsep}{os.environ['PATH']}",
           "LC_ALL": "C", "CC": "cc", "CFLAGS": "-O2 -g0"}
    for name, version in RELEASES:
        release = f"{name}-{version}"
        # Python and its gzip reader are stage zero. Both upstream archives
        # contain only ordinary files and directories inside a single root.
        with tarfile.open(fileobj=io.BytesIO(files[f"{release}.tar.gz"]), mode="r:gz") as archive:
            members = archive.getmembers()
            if any(not (m.isfile() or m.isdir()) or not Path(m.name).parts
                   or Path(m.name).parts[0] != release or ".." in Path(m.name).parts for m in members):
                raise ValueError(f"Unexpected path or member type in {release}")
            archive.extractall(stage, members=members)
        source = stage / release
        build_env = env.copy()
        if name == "tar" and platform.system() == "Darwin":
            build_env["LIBS"] = "-liconv"
        if name == "tar" and os.geteuid() == 0:
            # GNU configure cannot probe mknod as namespace root. SafeVote
            # extracts ordinary files and never needs the special-file path.
            build_env["gl_cv_func_mknod_works"] = "no"
        options = ["--disable-nls"] if name == "tar" else []
        subprocess.run(["./configure", "--disable-dependency-tracking", *options],
                       cwd=source, env=build_env, check=True)
        make = ["make", "-j4"]
        if name == "gzip" and platform.system() == "Linux" and platform.machine() == "aarch64":
            # GNU bug 81904: parse the arm64 signal context before gzip.h's
            # "head" macro. Scope this to gzip.o, after configure writes config.h.
            make.append("--eval=gzip.o: CPPFLAGS += -include config.h -include signal.h")
        subprocess.run(make, cwd=source, env=build_env, check=True)
        binary = source / ("src/tar" if name == "tar" else "gzip")
        installed = commands / name
        shutil.copy2(binary, installed)
        result = subprocess.check_output([installed, "--version"], env=env, text=True)
        expected = f"tar (GNU tar) {version}" if name == "tar" else f"gzip {version}"
        if result.splitlines()[0] != expected:
            raise ValueError(f"Unexpected version for archive tool {name}")
    return {"PATH": env["PATH"]}
