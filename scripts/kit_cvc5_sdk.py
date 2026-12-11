"""Optional private macOS arm64 SDK headers for the upstream lean-cvc5 FFI target."""
import hashlib
import io
import os
from pathlib import Path
import re
import shlex
import zipfile

from kit_inventory import _host, _regular

DIRECTORY = "veil-cvc5-sdk"
ARCHIVE = "macos-arm64-headers.zip"


def pack(sdk, output):
    """Store flat file contents in fixed order without host metadata or zlib variation."""
    sdk = sdk.resolve(strict=True)
    include = sdk / "usr/include"
    if not (include / "c++/v1/vector").is_file():
        raise ValueError("missing SDK libc++ headers")
    with zipfile.ZipFile(output, "x") as archive:
        for path in [sdk / "SDKSettings.json", *sorted(include.rglob("*"))]:
            # Keep in-tree file aliases (e.g. pthread.h). Frameworks and
            # external SDK directories are outside this compilation input.
            if path.is_symlink() and not path.resolve().is_relative_to(include):
                continue
            if path.is_file():
                info = zipfile.ZipInfo(path.relative_to(sdk).as_posix())
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                archive.writestr(info, path.read_bytes())


def _archive(root, kit):
    directory = kit / DIRECTORY
    if not os.path.lexists(directory):
        return
    if (_host() != ("Darwin", "arm64") or not (kit / "veil").is_dir()
            or directory.is_symlink() or not directory.is_dir()
            or sorted(p.name for p in directory.iterdir()) != [ARCHIVE]):
        raise ValueError("expected macOS arm64 Veil SDK inputs")
    archive = directory / ARCHIVE
    pin = (root / "scripts/kit_cvc5_sdk.sha256").read_text(encoding="ascii")
    if (not re.fullmatch(f"[0-9a-f]{{64}}  {re.escape(ARCHIVE)}\n", pin)
            or archive.is_symlink() or not archive.is_file() or archive.stat().st_size > 64 * 1024**2):
        raise ValueError("invalid cvc5 SDK archive or pin")
    with _regular(archive) as stream:
        content = stream.read(64 * 1024**2 + 1)
    if len(content) > 64 * 1024**2 or hashlib.sha256(content).hexdigest() != pin[:64]:
        raise ValueError("cvc5 SDK headers differ from source pin")
    return content


def verify(root, kit):
    _archive(root, kit)


def acquire(root, kit):
    supplied = os.environ.get("SAFEVOTE_KIT_CVC5_SDK")
    if supplied is None:
        return
    if not supplied or not (kit / "veil").is_dir() or _host() != ("Darwin", "arm64"):
        raise ValueError("SAFEVOTE_KIT_CVC5_SDK requires a macOS arm64 Veil kit")
    directory = kit / DIRECTORY
    directory.mkdir()
    pack(Path(supplied), directory / ARCHIVE)
    verify(root, kit)


def prepare(root, kit, work, commands):
    content = _archive(root, kit)
    if content is None:
        return
    lean = work / "toolchain/veil-lean"
    clang, builtin = lean / "bin/clang", lean / "include/clang"
    if not os.access(clang, os.X_OK) or not (builtin / "stddef.h").is_file():
        raise ValueError("missing kit Clang or compiler headers")
    sdk = work / DIRECTORY
    sdk.mkdir(mode=0o700)
    # Only unpack the archive matching the exact pin above.
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        archive.extractall(sdk)
    flags = [str(clang), "--no-default-config", "--target=arm64-apple-macosx14.0", f"-ffile-prefix-map={work}=.", "-fno-modules", "-nostdinc", "-nostdinc++",
             "-isysroot", str(sdk), "-isystem", str(sdk / "usr/include/c++/v1"),
             "-isystem", str(builtin), "-isystem", str(sdk / "usr/include")]
    wrapper = commands / "clang"
    with wrapper.open("x", encoding="utf-8") as out:
        out.write('#!/bin/sh\nexec ' + shlex.join(flags) + ' "$@"\n')
    wrapper.chmod(0o700)
