"""Retain the two Playwright engines used to test the shared browser verifier."""
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import stat
import subprocess
import tempfile
from typing import NamedTuple

import kit_browser_zip
from kit_browser_metadata import revisions
from kit_inventory import _regular


class Pin(NamedTuple):
    revision: str
    version: str
    url: str
    sha256: str
    executable: str

    @property
    def filename(self):
        return self.url.rsplit("/", 1)[1]


# Bootstrapping always uses the independent checkout's reviewed pins.
PINS = {host: {name: Pin(**pin) for name, pin in engines.items()}
        for host, engines in json.loads(Path(__file__).with_name("kit_browser_pins.json").read_bytes()).items()}


def platform_id():
    system, arch = platform.system(), platform.machine()
    if system == "Darwin" and arch == "arm64":
        # Playwright maps newer Darwin versions to its latest published build.
        if platform.mac_ver()[0].split(".")[0] in ("26", "27"):
            return "mac26-arm64"
    if system == "Linux" and arch == "x86_64":
        release = dict(line.split("=", 1) for line in Path("/etc/os-release").read_text().splitlines()
                       if "=" in line and not line.startswith("#"))
        if release.get("ID", "").strip('"') == "ubuntu" and release.get("VERSION_ID", "").strip('"') == "24.04":
            return "ubuntu24.04-x64"
    raise ValueError(f"No reviewed browser pair for {system} {arch} on this OS version")


def _plan(source, kit):
    host = platform_id()
    pins = PINS[host]
    with _regular(source / "scripts/kit_browser_pins.json") as file:
        if json.load(file).get(host) != {name: pin._asdict() for name, pin in pins.items()}:
            raise ValueError("Browser pins differ from the reviewed checkout")
    if revisions(source, kit, host) != {name: (pin.revision, pin.version) for name, pin in pins.items()}:
        raise ValueError("Browser pins differ from the retained Playwright revisions")
    with _regular(source / "tests/package-lock.json") as file:
        dependency = json.load(file)["packages"]["node_modules/playwright-core"]
    engines = {name: dict(**pin._asdict(), archive=pin.filename, directory=_directory(name, pin))
               for name, pin in pins.items()}
    index = dict(version=1, platform=host, engines=engines,
                 playwrightCore=dict(version=dependency["version"], integrity=dependency["integrity"]))
    return pins, (json.dumps(index, sort_keys=True, indent=2) + "\n").encode()


def _directory(name, pin):
    return name.replace("-", "_") + "-" + pin.revision


def _check_archive(path, pin):
    digest = hashlib.sha256()
    with _regular(path) as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b""):
            digest.update(chunk)
    if digest.hexdigest() != pin.sha256:
        raise ValueError(f"Browser SHA-256 mismatch for {pin.filename}")


def acquire(source: Path, kit: Path):
    supplied = os.environ.get("SAFEVOTE_KIT_BROWSERS")
    if supplied is None:
        return
    if supplied != "download" and (not supplied or Path(supplied).is_symlink() or not Path(supplied).is_dir()):
        raise ValueError("Expected a browser archive directory or 'download'")
    target = kit / "browsers"
    if os.path.lexists(target):
        raise ValueError("Expected a new browser kit")
    pins, index = _plan(source, kit)
    with tempfile.TemporaryDirectory(dir=kit) as tmp:
        stage = Path(tmp) / "browsers"
        stage.mkdir()
        for pin in pins.values():
            output = stage / pin.filename
            if supplied == "download":
                subprocess.run(["curl", "--disable", "--fail", "--location", "--silent", "--show-error",
                                "--retry", "3", "--proto", "=https", "--proto-redir", "=https",
                                "--max-filesize", str(kit_browser_zip.MAX_ZIP), "--output", output, pin.url], check=True)
            else:
                with _regular(Path(supplied) / pin.filename) as file, output.open("xb") as copy:
                    if os.fstat(file.fileno()).st_size > kit_browser_zip.MAX_ZIP:
                        raise ValueError("Oversized browser archive")
                    shutil.copyfileobj(file, copy)
            _check_archive(output, pin)
        (stage / "index.json").write_bytes(index)
        stage.rename(target)


def _exact(root, names):
    if not stat.S_ISDIR(root.lstat().st_mode) or {path.name for path in root.iterdir()} != names:
        raise ValueError("Unexpected browser directory contents")


def _verified(source, kit):
    root = kit / "browsers"
    pins, index = _plan(source, kit)
    _exact(root, {pin.filename for pin in pins.values()} | {"index.json"})
    with _regular(root / "index.json") as file:
        if file.read(len(index) + 1) != index:
            raise ValueError("Browser dependency index mismatch")
    for pin in pins.values():
        _check_archive(root / pin.filename, pin)
    return pins


def verify(source: Path, kit: Path):
    if os.path.lexists(kit / "browsers"):
        _verified(source, kit)


def _check_tree(kit, pins, destination):
    _exact(destination, {_directory(name, pin) for name, pin in pins.items()})
    for name, pin in pins.items():
        folder = destination / _directory(name, pin)
        kit_browser_zip.verify(kit / "browsers" / pin.filename, folder)
        mode = (folder / pin.executable).lstat().st_mode
        if not stat.S_ISREG(mode) or not mode & 0o111:
            raise ValueError(f"Expected browser executable for {name}")


def prepare(source: Path, kit: Path, destination: Path) -> Path:
    if not os.path.lexists(kit / "browsers"):
        raise ValueError("Replay requires a kit collected with SAFEVOTE_KIT_BROWSERS")
    pins = _verified(source, kit)
    if os.path.lexists(destination):
        raise ValueError("Expected a fresh browser installation")
    with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
        stage = Path(tmp) / "engines"
        stage.mkdir()
        for name, pin in pins.items():
            kit_browser_zip.restore(kit / "browsers" / pin.filename, stage / _directory(name, pin))
        _check_tree(kit, pins, stage)
        stage.rename(destination)
    return destination


def verify_tree(source: Path, kit: Path, destination: Path):
    _check_tree(kit, _verified(source, kit), destination)
