"""Two pinned native downloads for the isolated Veil workspace. Only acquire fetches."""

import os
from pathlib import Path
import platform
import shutil
import subprocess

import kit_toolchain


_NOTICE = "Zipperposition-LICENSE"
_LICENSE = ("https://raw.githubusercontent.com/sneeuwballen/zipperposition/"
            "1051eaafb0040262f1e9acd338e0f605cd2d8c17/LICENSE")


def _releases(root: Path) -> dict:
    system = {"Linux": "Linux", "Darwin": "macOS"}.get(platform.system())
    machine = platform.machine()
    arch = "arm64" if machine == "aarch64" else machine
    if not system or arch not in ("arm64", "x86_64"):
        raise ValueError("Unsupported Veil host")
    # Match the two locked lakefiles. lean-auto chooses by OS only.
    cvc5 = f"cvc5-{system}-{arch}-static.zip"
    solver = ("zipperposition-bin-macos-big-sur.exe.zip" if system == "macOS"
              else "zipperposition-bin-ubuntu-latest-4.12.x.exe.zip")
    targets = {
        cvc5: ("https://github.com/abdoo8080/cvc5/releases/download/cvc5-1.3.2/" + cvc5,
               "cvc5"),
        solver: ("https://github.com/sneeuwballen/zipperposition/releases/download/2.1/" + solver,
                 "auto/.lake/build"),
        _NOTICE: (_LICENSE, None),
    }
    pins = root / "scripts/kit_veil_downloads.sha256"
    return {name: (url, kit_toolchain._pin(pins, url), package)
            for name, (url, package) in targets.items()}


def _enabled(kit: Path) -> bool:
    veil = kit / "veil"
    if veil.is_symlink() or (veil.exists() and not veil.is_dir()):
        raise ValueError("Expected a Veil directory")
    if veil.is_dir():
        return True
    if os.path.lexists(kit / "veil-downloads"):
        raise ValueError("Unexpected downloads without Veil")
    return False


def _regular(path: Path) -> Path:
    if path.is_symlink() or not path.is_file():
        raise ValueError("Expected a regular Veil input")
    return path


def acquire(root: Path, kit: Path) -> None:
    if not _enabled(kit):
        return
    releases = _releases(root)
    directory = kit / "veil-downloads"
    directory.mkdir(mode=0o700)
    cache = os.environ.get("SAFEVOTE_KIT_DOWNLOADS")
    for name, (url, digest, _) in releases.items():
        target = directory / name
        if name == _NOTICE:
            shutil.copyfile(_regular(root / "third_party" / name), target)
        elif cache:
            shutil.copyfile(_regular(Path(cache) / name), target)
        else:
            subprocess.run([
                "curl", "--disable", "--fail", "--silent", "--show-error", "--location",
                "--proto", "=https", "--proto-redir", "=https", "--retry", "3",
                "--connect-timeout", "20", "--output", str(target), url,
            ], check=True)
        kit_toolchain._check(target, digest)


def _checked(root: Path, kit: Path, work: Path = None) -> dict:
    releases = _releases(root)
    directory = kit / "veil-downloads"
    if (directory.is_symlink() or not directory.is_dir()
            or {p.name for p in directory.iterdir()} != set(releases)):
        raise ValueError("Expected only the host Veil downloads and notice")
    kit_toolchain._check(_regular(root / "third_party" / _NOTICE), releases[_NOTICE][1])
    downloads = {}
    for name, (url, digest, package) in releases.items():
        source = _regular(directory / name)
        if work is not None:
            source = shutil.copyfile(source, work / "veil-downloads" / name)
            source.chmod(0o600)
        kit_toolchain._check(source, digest)
        if work is not None and package:
            target = work / "veil/.lake/packages" / package / name
            downloads[url] = (str(source), str(target), digest, source.stat().st_size)
    return downloads


def verify(root: Path, kit: Path) -> None:
    if _enabled(kit):
        _checked(root, kit)


# Lake 4.35.0's download invocation only. No redirects or network fallback.
# Use isolated Python and embed the approved URL/path map as literals.
_ADAPTER = '''#!/usr/bin/env -S python3 -I
import hashlib
import os
from pathlib import Path
import sys

downloads = {downloads!r}
args = sys.argv[1:]
if (len(args) != 7 or args[:4] != ["-s", "-S", "-f", "-o"]
        or args[5] != "-L" or args[6] not in downloads):
    sys.exit("Unexpected offline Veil download")
source, dest, digest, size = downloads[args[6]]
source, target = Path(source), Path(dest)
if args[4] != dest or target.parent.resolve(strict=True) != target.parent:
    sys.exit("Unexpected offline Veil destination")
if source.is_symlink() or not source.is_file() or source.stat().st_size != size:
    sys.exit("Invalid offline Veil archive")
data = source.read_bytes()
if hashlib.sha256(data).hexdigest() != digest:
    sys.exit("Invalid offline Veil archive")
with os.fdopen(os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as out:
    out.write(data)
'''


def prepare(root: Path, kit: Path, work: Path) -> dict[str, str]:
    """Return a CURL override only for the isolated Veil build."""
    if not _enabled(kit):
        return {}
    work = work.resolve(strict=True)
    directory = work / "veil-downloads"
    directory.mkdir(mode=0o700)
    downloads = _checked(root, kit, work)
    adapter = directory / "curl"
    with adapter.open("x", encoding="utf-8") as out:
        out.write(_ADAPTER.format(downloads=downloads))
    adapter.chmod(0o700)
    return {"CURL": str(adapter)}
