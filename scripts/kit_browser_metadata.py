"""Read the selected browser revisions from the verified, offline Playwright npm input."""
import base64
import gzip
import hashlib
import io
from pathlib import Path
import re
import tarfile

from kit_npm import _locked_packages, _project_json

_BROWSERS = {"chromium-headless-shell", "webkit"}
_HOSTS = {"mac26-arm64", "ubuntu24.04-x64"}


def _package(archive: Path, digest: bytes) -> dict:
    if archive.parent.is_symlink() or archive.is_symlink() or not archive.is_file():
        raise ValueError("Missing regular playwright-core archive")
    with archive.open("rb") as stream:
        data = stream.read((64 << 20) + 1)
    if len(data) > 64 << 20 or hashlib.sha512(data).digest() != digest:
        raise ValueError("playwright-core archive differs from lockfile integrity")
    # Apply the same expanded-size bound as kit_npm.verify, including tar headers.
    with gzip.GzipFile(fileobj=io.BytesIO(data)) as compressed:
        raw = compressed.read((64 << 20) + 1)
    if len(raw) > 64 << 20:
        raise ValueError("Oversized playwright-core archive")
    files = {}
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:") as tar:
        for member in tar:
            _, _, name = member.name.partition("/")
            if name not in ("package.json", "browsers.json"):
                continue
            if (member.name != "package/" + name or name in files or not member.isfile()
                    or not 0 < member.size <= 1024 * 1024):
                raise ValueError("Invalid or duplicate playwright-core metadata file")
            with tar.extractfile(member) as stream:
                files[name] = _project_json(stream.read(), Path(member.name))
    if files.keys() != {"package.json", "browsers.json"}:
        raise ValueError("Missing playwright-core metadata")
    return files


def revisions(source: Path, kit: Path, platform: str) -> dict[str, tuple[str, str]]:
    """Return (revision, browserVersion) for both engines on a supported Playwright host."""
    if platform not in _HOSTS:
        raise ValueError(f"Unsupported Playwright host platform: {platform}")
    lock = (source / "tests/package-lock.json").read_bytes()
    packages = _locked_packages(source, "tests", lock)
    pin = packages[""].get("devDependencies", {}).get("playwright-core")
    package = packages.get("node_modules/playwright-core", {})
    if (not isinstance(pin, str) or package.get("version") != pin
            or package.get("resolved") != f"https://registry.npmjs.org/playwright-core/-/playwright-core-{pin}.tgz"):
        raise ValueError("Expected a direct playwright-core test dependency pinned to its registry archive")
    integrity = package.get("integrity")
    if not isinstance(integrity, str) or not integrity.startswith("sha512-"):
        raise ValueError("Missing playwright-core SHA-512 integrity")
    digest = base64.b64decode(integrity[7:], validate=True)
    if len(digest) != 64 or base64.b64encode(digest).decode("ascii") != integrity[7:]:
        raise ValueError("Invalid playwright-core SHA-512 integrity")
    files = _package(kit / "npm" / (digest.hex() + ".tgz"), digest)
    manifest = files["package.json"]
    if (manifest.get("name"), manifest.get("version")) != ("playwright-core", pin):
        raise ValueError("Wrong retained playwright-core package identity")
    rows = files["browsers.json"].get("browsers")
    if not isinstance(rows, list):
        raise ValueError("Missing playwright-core browser list")
    found = {}
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("name"), str):
            raise ValueError("Invalid playwright-core browser entry")
        name = row["name"]
        if name not in _BROWSERS:
            continue
        overrides = row.get("revisionOverrides", {})
        if not isinstance(overrides, dict) or platform in overrides:
            raise ValueError(f"Unsupported revision override for {name} on {platform}")
        revision, version = row.get("revision"), row.get("browserVersion")
        if (name in found or not isinstance(revision, str) or not re.fullmatch(r"[1-9][0-9]*", revision)
                or not isinstance(version, str) or not re.fullmatch(r"[0-9]+(?:\.[0-9]+)+", version)):
            raise ValueError(f"Invalid or duplicate revision metadata for {name}")
        found[name] = (revision, version)
    if found.keys() != _BROWSERS:
        raise ValueError("Missing pinned Playwright browser")
    return found
