"""Retain the extracted source's pinned Maven repository and Gradle distribution."""
import hashlib
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
from xml.etree import ElementTree as ET

import android_maven
import kit_mirror
import kit_toolchain

GRADLE_URL = "https://services.gradle.org/distributions/gradle-8.10.2-bin.zip"
GRADLE = Path(GRADLE_URL).name
MAX_POM = 1024 * 1024


def _regular(path: Path) -> Path:
    path = kit_mirror._direct(path)
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise ValueError(f"Expected a regular Android input: {path}")
    return path


def _pins(source: Path) -> tuple[Path, str]:
    project = source / "ui/kotlin"
    data = _regular(project / "gradle.sha256").read_bytes().decode("ascii")
    pin = re.fullmatch(r"([0-9a-f]{64})  " + re.escape(GRADLE_URL) + r"\n", data)
    if not pin:
        raise ValueError("Expected exactly one pinned Gradle distribution")
    return _regular(project / "maven.sha256"), pin[1]


class _PomTree(ET.TreeBuilder):
    def doctype(self, name, pubid, system):
        raise ValueError("Maven POM must not contain a document type declaration")


def _check_pom(path: Path, digest: str, expected: tuple[str, str, str]) -> None:
    with _regular(path).open("rb") as stream:
        data = stream.read(MAX_POM + 1)
    if len(data) > MAX_POM or hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"Oversized or unverified Maven POM: {path.name}")
    try:
        project = ET.fromstring(data, parser=ET.XMLParser(target=_PomTree()))
    except (ET.ParseError, LookupError, ValueError) as error:
        raise ValueError(f"Invalid Maven POM: {path.name}") from error
    if project.tag not in ("project", "{http://maven.apache.org/POM/4.0.0}project"):
        raise ValueError(f"Unexpected Maven POM root: {path.name}")
    namespace = project.tag.removesuffix("project")

    def child(node, name):
        matches = node.findall("{*}" + name)
        if len(matches) > 1 or (matches and matches[0].tag != namespace + name):
            raise ValueError(f"Ambiguous Maven {name} in {path.name}")
        return matches[0] if matches else None

    # Only group and version can come from the POM's immediate parent
    # declaration. Never resolve a URL, relativePath, or property expression.
    parent = child(project, "parent")
    for key, wanted in zip(("groupId", "artifactId", "version"), expected):
        item = child(project, key)
        if item is None and parent is not None and key != "artifactId":
            item = child(parent, key)
        if item is None or len(item) or (item.text or "").strip() != wanted:
            raise ValueError(f"Maven {key} mismatch in {path.name}")


def _coordinates(repo: Path, manifest: Path) -> None:
    # All paths come from the pinned URL list, never from downloaded XML.
    pins = {android_maven._relative(url): digest
            for url, digest in android_maven.manifest(manifest).items()}
    for path, digest in pins.items():
        *group, artifact, version, filename = path.parts
        if any("." in part for part in group):
            raise ValueError(f"Noncanonical Maven group path: {path}")
        stem = f"{artifact}-{version}"
        pom = path.with_name(stem + ".pom")
        if pom not in pins:
            raise ValueError(f"Missing Maven POM for {path}")
        if path == pom:
            _check_pom(repo / path, digest, (".".join(group), artifact, version))
        elif filename != stem + ".module" and not re.fullmatch(
                re.escape(stem) + r"(-[A-Za-z0-9_][A-Za-z0-9_.+-]*)?\.jar", filename):
            raise ValueError(f"Unexpected Maven artifact name: {path}")


def acquire(source: Path, kit: Path) -> None:
    manifest, digest = _pins(source)
    directory = kit_mirror._direct(kit / "android")
    directory.mkdir(mode=0o700, parents=True)
    repo = directory / "maven"
    local = os.environ.get("SAFEVOTE_KIT_ANDROID_MAVEN")
    if local:
        android_maven.stage(Path(local), repo, manifest)
    else:
        android_maven.fetch(repo, manifest)
    _coordinates(repo, manifest)

    archive = directory / GRADLE
    cache = os.environ.get("SAFEVOTE_KIT_DOWNLOADS")
    if cache:
        shutil.copyfile(_regular(Path(cache) / GRADLE), archive)
    else:
        subprocess.run([
            "curl", "--disable", "--fail", "--silent", "--show-error", "--location",
            "--proto", "=https", "--proto-redir", "=https", "--retry", "3",
            "--connect-timeout", "20", "--output", str(archive), GRADLE_URL,
        ], check=True)
    kit_toolchain._check(_regular(archive), digest)


def _checked(source: Path, kit: Path) -> tuple[Path, Path]:
    manifest, digest = _pins(source)
    directory = kit_mirror._direct(kit / "android")
    if {p.name for p in directory.iterdir()} != {"maven", GRADLE}:
        raise ValueError("Unexpected Android kit contents")
    kit_toolchain._check(_regular(directory / GRADLE), digest)
    _coordinates(directory / "maven", manifest)
    return directory / "maven", manifest


def verify(source: Path, kit: Path) -> None:
    repo, manifest = _checked(source, kit)
    android_maven.verify(repo, manifest)


def prepare(source: Path, kit: Path, output: Path) -> dict[str, str]:
    # The project reads only its private local repository. Keep Gradle pinned
    # for Android builders without installing or invoking it during bootstrap.
    repo, manifest = _checked(source, kit)
    android_maven.stage(repo, source / "build/android-maven", manifest)
    return {}
