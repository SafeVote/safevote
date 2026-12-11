"""Retain the extracted source's pinned Maven repository and Gradle distribution."""
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess

import android_maven
import kit_mirror
import kit_toolchain

GRADLE_URL = "https://services.gradle.org/distributions/gradle-8.10.2-bin.zip"
GRADLE = Path(GRADLE_URL).name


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
