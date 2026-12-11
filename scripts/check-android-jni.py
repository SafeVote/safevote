#!/usr/bin/env python3
"""Run the serial Kotlin ownership probe in Android's standalone ART process.

Use the local repository from make android-deps, JAVA_HOME, ANDROID_HOME
(platform 35), and Node. No Gradle, downloads, APK,
installation or signing. For a device also supply a recent Android NDK
aarch64-linux-android28-clang, adb on PATH, and an Android libsafevote.so
and its complete set of non-system DT_NEEDED dependencies for that ABI.
Set each ELF SONAME to the library filename. Leave runtime paths unset
or use $ORIGIN. The driver's sibling llvm-readelf checks the staged files
against the NDK's arm64 API 28 system libraries before any adb call.
This does not check dynamic loads, symbol versions or device resolution.
"""
import argparse
import hashlib
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import android_maven  # noqa: E402

JNI = "libsafevote_draft_jni.so"


def build_dex(work: Path, maven: Path) -> Path:
    # Use precisely the Kotlin version in the practice project's offline inputs.
    # A newer host kotlinc may emit metadata that the SDK's D8 cannot read.
    pins = android_maven.manifest()
    jars = []
    for name in ("builder-8.8.2", "kotlin-stdlib-2.1.20", "kotlin-compiler-embeddable-2.1.20",
                 "kotlin-script-runtime-2.1.20", "kotlin-reflect-1.6.10",
                 "kotlin-daemon-embeddable-2.1.20", "trove4j-1.0.20200330",
                 "kotlinx-coroutines-core-jvm-1.8.0", "annotations-13.0"):
        url, = (u for u in pins if u.endswith("/" + name + ".jar"))
        jar = work / (name + ".jar")
        with (maven / android_maven._relative(url)).open("rb") as src, jar.open("xb") as dest:
            if android_maven._digest(src, dest) != pins[url]:
                raise ValueError(f"Unexpected Kotlin input: {name}")
        jars.append(str(jar))
    builder, *compiler = jars
    sdk = Path(os.environ["ANDROID_HOME"]).resolve()
    java = Path(os.environ["JAVA_HOME"]).resolve() / "bin/java"
    classes, dex = work / "classes.jar", work / "probe.jar"
    subprocess.run([java, "-cp", os.pathsep.join(compiler), "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
                    "-no-stdlib", "-no-reflect", "-classpath", compiler[0], "-jvm-target", "17",
                    "clients/kotlin/SyntheticDraft.kt", "tests/clients/JniCleanup.kt",
                    "-d", classes], cwd=ROOT, check=True)
    # The pinned Android Gradle plugin bundles a compatible D8.
    subprocess.run([java, "-cp", builder, "com.android.tools.r8.D8", "--release", "--min-api", "28",
                    "--lib", sdk / "platforms/android-35/android.jar",
                    "--output", dex, classes, compiler[0]], check=True)
    with ZipFile(dex) as archive:
        data = archive.read("classes.dex")
        if any(name not in data for name in (b"LJniCleanupKt;", b"Lorg/safevote/SyntheticDraft;",
                                             b"boundary", b"JNI cleanup checked")):
            raise ValueError("Missing cleanup probe in Android DEX")
    return dex


def arm64_shared(path: Path) -> bool:
    with path.open("rb") as f:
        header = f.read(20)
    return header[:7] == b"\x7fELF\x02\x01\x01" and header[16:] == b"\x03\x00\xb7\x00"


def check_library(path: Path) -> None:
    # This checks the ELF architecture, not whether an arm64 build targets
    # Android. The operator must supply the trusted Android libraries.
    if not arm64_shared(path):
        raise ValueError(f"Expected an arm64 ELF shared library: {path.name}")


def dependencies(readelf: Path, library: Path) -> set[str]:
    # Inspect without loading target code or searching the host library path.
    result = subprocess.run([readelf, "--dynamic", "--wide", library], check=True,
                            capture_output=True, text=True, env=dict(os.environ, LC_ALL="C"))
    entries = re.findall(r"(?m)^[ \t]*0x[0-9a-fA-F]+[ \t]+\((\w+)\)[ \t]*(.*)$", result.stdout)
    counts = re.findall(r"(?m)^Dynamic section .* contains (\d+) entries:", result.stdout)
    if result.stderr or not entries or counts != [str(len(entries))] or entries[-1][0] != "NULL":
        raise ValueError(f"Unreadable dynamic table: {library.name}")
    if [value for tag, value in entries if tag == "SONAME"] != [f"Library soname: [{library.name}]"]:
        raise ValueError(f"Missing or inconsistent SONAME: {library.name}")
    needed = set()
    for tag, value in entries:
        if tag == "NEEDED":
            match = re.fullmatch(r"Shared library: \[(lib[A-Za-z0-9_.+-]+\.so)\]", value)
            if not match:
                raise ValueError(f"Invalid dependency name: {library.name}")
            needed.add(match[1])
        if tag in ("RPATH", "RUNPATH") and value != f"Library {tag.lower()}: [$ORIGIN]":
            raise ValueError(f"Unexpected runtime search path: {library.name}")
    return needed


def check_closure(cc: Path, common: dict[str, Path]) -> set[str]:
    # Only target API stubs are system-provided. In particular, libc++_shared
    # must travel with its consumer. Skip linker scripts such as libc++.so.
    if cc.name != "aarch64-linux-android28-clang":
        raise ValueError("Expected the arm64 API 28 NDK Clang driver")
    api = cc.parent.parent / "sysroot/usr/lib/aarch64-linux-android/28"
    system = {p.name for p in api.glob("*.so") if arm64_shared(p)}
    if "libc.so" not in system:
        raise ValueError("Missing arm64 API 28 NDK stubs alongside Clang")
    if system.intersection(common):
        raise ValueError("Cannot replace an Android system library")
    pending = {"libsafevote.so"}
    seen = set()
    while pending:
        name = pending.pop()
        if name not in common:
            raise ValueError(f"Missing Android runtime dependency: {name}")
        seen.add(name)
        pending.update(dependencies(cc.with_name("llvm-readelf"), common[name]) - system - seen)
    if seen != common.keys():
        raise ValueError("Unexpected library outside the Android runtime dependencies")
    return system


def build_native(work, cc, libraries):
    # Stage only the explicitly supplied libraries, excluding any JNI bridge.
    common = {}
    for path in libraries:
        if (not re.fullmatch(r"lib[A-Za-z0-9_.+-]+\.so", path.name) or
                path.name == JNI or path.name in common):
            raise ValueError("Expected distinct library names and no prebuilt JNI bridge")
        staged = work / path.name
        with path.open("rb") as src, staged.open("xb") as dst:
            shutil.copyfileobj(src, dst)
        check_library(staged)
        common[path.name] = staged
    if "libsafevote.so" not in common:
        raise ValueError("An Android libsafevote.so is required")
    system = check_closure(cc, common)
    bridge = (ROOT / "clients/kotlin/safevote_draft_jni.c").read_text()
    loop = "j < inputs[i].len;"
    if bridge.count(loop) != 1:
        raise ValueError("Review the JNI short-wipe control")
    for variant in ("checked", "short"):
        folder = work / variant
        folder.mkdir()
        if variant == "short":
            (folder / "safevote_draft_jni.c").write_text(bridge.replace(loop, "j < inputs[i].len / 2;"))
        subprocess.run([cc, "-std=c11", "-O2", "-fPIC", "-shared", "-Wl,-z,defs",
                        f"-Wl,-soname,{JNI}", "-Wl,-z,max-page-size=16384", "-I", folder, "-I", "native",
                        "-I", "clients/kotlin", "tests/clients/jni-cleanup.c",
                        "-L", work, "-lsafevote", "-o", folder / JNI], check=True, cwd=ROOT)
        check_library(folder / JNI)
        if dependencies(cc.with_name("llvm-readelf"), folder / JNI) - system != {"libsafevote.so"}:
            raise ValueError(f"Unexpected JNI dependencies: {variant}")
    return list(common.values())


def device(serial, dex, libs, fixture):
    adb = ["adb", "-s", serial]
    shell = [*adb, "shell", "-T"]
    directory = "/data/local/tmp/safevote-" + secrets.token_hex(12)
    abi = subprocess.check_output([*shell, "getprop", "ro.product.cpu.abi"], timeout=20)
    if abi.strip() != b"arm64-v8a":
        raise ValueError("Select an Android arm64 test device")
    subprocess.run([*shell, "mkdir", "-m", "700", directory], check=True, timeout=20)
    try:
        subprocess.run([*adb, "push", dex, *libs, directory + "/"], check=True, timeout=180)
        # Android requires dynamically loaded DEX to be read-only.
        jar = directory + "/probe.jar"
        subprocess.run([*shell, "chmod", "400", jar], check=True, timeout=20)
        for name, code, output in (("checked", 0, b"JNI cleanup checked\n"), ("short", 87, b"")):
            subprocess.run([*adb, "push", dex.parent / name / JNI, directory + "/" + JNI],
                           check=True, timeout=60)
            # Fresh ART process each time. No PTY translation of the framed bytes.
            reply = subprocess.run([*shell, f"CLASSPATH={jar}", f"LD_LIBRARY_PATH={directory}",
                                    "/system/bin/app_process64", f"-Djava.library.path={directory}",
                                    "/system/bin", "JniCleanupKt"], input=fixture,
                                   capture_output=True, timeout=600)
            if reply.returncode != code or reply.stdout != output:
                raise ValueError(f"{name} JNI probe failed (exit {reply.returncode})")
    finally:
        subprocess.run([*shell, "rm", "-rf", directory], check=True, timeout=30)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--dex-only", action="store_true", help="check the Kotlin/DEX stage without an NDK")
    mode.add_argument("--build-only", action="store_true", help="link both probes without using adb")
    mode.add_argument("--serial", help="run on this adb device, then remove the temporary files")
    parser.add_argument("--maven", type=Path, default=ROOT / "build/android-maven")
    parser.add_argument("--cc", type=Path, help="NDK arm64 API 28 Clang driver")
    parser.add_argument("libraries", type=Path, nargs="*", help="Android libsafevote.so and dependencies")
    args = parser.parse_args()
    if args.serial is not None and not args.serial.strip():
        parser.error("select a device serial")
    if args.dex_only and (args.libraries or args.cc):
        parser.error("--dex-only does not take native inputs")
    if not args.dex_only and (not args.cc or not args.libraries):
        parser.error("provide --cc and the Android libraries")
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp).resolve()
        dex = build_dex(work, args.maven)
        fixture = subprocess.check_output(["node", "tests/clients/draft-benchmark.ts"], cwd=ROOT)
        print("Synthetic packet SHA-256", hashlib.sha256(fixture).hexdigest())
        print("DEX archive SHA-256", hashlib.sha256(dex.read_bytes()).hexdigest())
        if args.dex_only:
            return
        # Preserve the NDK driver name, which selects the target.
        libs = build_native(work, args.cc.absolute(), args.libraries)
        for lib in [*libs, work / "checked" / JNI, work / "short" / JNI]:
            print(lib.relative_to(work), "SHA-256", hashlib.sha256(lib.read_bytes()).hexdigest())
        if args.serial:
            device(args.serial, dex, libs, fixture)
            print("Android JNI cleanup checked and short wipe detected")


if __name__ == "__main__":
    main()
