"""Restore the pinned Android build tools and assemble the unsigned APK."""
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
import android_gradle
import android_jdk
import android_sdk
import kit_android
import kit_archive_tools
import kit_inventory
import kit_source
import kit_toolchain

DIRECTORY = "android-host"
PLATFORM = "platform-35_r02.zip"
JDK_BASE = "https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.21.1%2B2/"
SDK_BASE = "https://dl.google.com/android/repository/"
PROFILES = {
    ("Darwin", "arm64"): ("kit_android_host.sha256", "aarch64_mac", "macosx", "Contents/Home"),
    ("Linux", "x86_64"): ("kit_android_host_linux.sha256", "x64_linux", "linux", "."),
}
APK = Path("source/ui/kotlin/build/outputs/apk/release/SafeVoteDesk-release-unsigned.apk")
ANDROID_SANDBOX = ("(version 1)(allow default)(deny network*)"
                   '(allow network-bind (local ip "localhost:*"))'
                   '(allow network-inbound (local ip "localhost:*"))'
                   '(allow network-outbound (remote ip "localhost:*"))')


def _profile():
    host = kit_inventory._host()
    if host not in PROFILES:
        raise ValueError("Android host profile requires macOS arm64 or Linux x86_64")
    return PROFILES[host]


def _releases():
    _, jdk_platform, sdk_platform, _ = _profile()
    jdk = JDK_BASE + f"OpenJDK17U-jdk_{jdk_platform}_hotspot_17.0.21.1_2.tar.gz"
    return jdk, jdk + ".sig", SDK_BASE + PLATFORM, SDK_BASE + f"build-tools_r35_{sdk_platform}.zip"


def _inputs(source, directory, destination=None):
    if directory.is_symlink() or not directory.is_dir():
        raise ValueError("Expected a regular Android host inputs directory")
    pins = source / "scripts" / _profile()[0]
    for url in _releases():
        name = Path(url).name
        expected = kit_toolchain._pin(pins, url)
        path = kit_android._regular(directory / name)
        if destination is not None:
            # Recheck the exact private copy passed to the extractor.
            path = shutil.copyfile(path, destination / name)
        kit_toolchain._check(path, expected)


def acquire(source, kit):
    supplied = os.environ.get("SAFEVOTE_KIT_ANDROID_HOST")
    if supplied is None:
        return
    if not supplied:
        raise ValueError("Set SAFEVOTE_KIT_ANDROID_HOST to the archive directory")
    destination = kit / DIRECTORY
    destination.mkdir(mode=0o700)
    _inputs(source, Path(supplied), destination)


def verify(source, kit):
    directory = kit / DIRECTORY
    if not os.path.lexists(directory):
        return
    if directory.is_symlink() or {p.name for p in directory.iterdir()} != {Path(u).name for u in _releases()}:
        raise ValueError("Unexpected Android host archive set")
    _inputs(source, directory)


def assemble(kit, digest, work):
    commit = kit_inventory.verify(kit, digest)
    source = work / "source"
    if kit_source.verify(work, kit, built=source) != commit:
        raise ValueError("Android build source differs from the approved kit")
    verify(source, kit)
    jdk_url, _, _, tools_url = _releases()
    stage = work / DIRECTORY
    stage.mkdir(mode=0o700)
    jdk = stage / "jdk"
    sdk = stage / "sdk"
    jdk.mkdir()
    (sdk / "platforms").mkdir(parents=True)
    (sdk / "build-tools").mkdir()
    with tempfile.TemporaryDirectory(dir=stage) as folder:
        copies = Path(folder)
        _inputs(source, kit / DIRECTORY, copies)
        gradle = copies / kit_android.GRADLE
        shutil.copyfile(kit_android._regular(kit / "android" / gradle.name), gradle)
        kit_toolchain._check(gradle, kit_android._pins(source)[1])
        archive_env = os.environ.copy()
        tar = Path("/usr/bin/tar")
        if (kit / kit_archive_tools.DIRECTORY).is_dir():
            commands = work / kit_archive_tools.DIRECTORY / "bin"
            tar = commands / "tar"
            if not os.access(commands / "gzip", os.X_OK):
                raise ValueError("Missing bootstrapped gzip")
            archive_env["PATH"] = str(commands) + os.pathsep + archive_env["PATH"]
        subprocess.run([tar, "-xzf", copies / Path(jdk_url).name, "-C", jdk, "--strip-components", "1"],
                       env=archive_env, check=True)
        for archive, dest in ((gradle, stage), (copies / PLATFORM, sdk / "platforms"),
                              (copies / Path(tools_url).name, sdk / "build-tools")):
            subprocess.run(["unzip", "-oq", archive, "-d", dest], check=True)
        (sdk / "build-tools/android-15").rename(sdk / android_sdk.TOOLS)
        launcher = stage / "gradle-8.10.2/bin/gradle"
        android_gradle.verify(source, gradle, launcher)
        java = jdk / _profile()[3]
        jdk_pin = hashlib.sha256(android_jdk.inventory(java)).hexdigest()
        sdk_pin = hashlib.sha256(android_sdk.inventory(sdk)).hexdigest()
        home = stage / "home"
        temp = stage / "tmp"
        home.mkdir()
        temp.mkdir()
        path = os.pathsep.join(map(str, (java / "bin", work / "toolchain/node/bin",
                                        work / "toolchain/lean/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin")))
        env = dict(PATH=path, HOME=str(home), CFFIXED_USER_HOME=str(home), TMPDIR=str(temp),
                   ANDROID_HOME=str(sdk), ANDROID_USER_HOME=str(home / ".android"),
                   GRADLE_USER_HOME=str(home / ".gradle"), JAVA_HOME=str(java),
                   JAVA_TOOL_OPTIONS=f'-Duser.home="{home}" -Djava.io.tmpdir="{temp}" -XX:-UsePerfData',
                   SAFEVOTE_ANDROID_GRADLE_ZIP=str(gradle), SAFEVOTE_ANDROID_SDK_SHA256=sdk_pin,
                   SAFEVOTE_ANDROID_JDK_SHA256=jdk_pin, npm_config_offline="true")
        subprocess.run(["make", "android-unsigned-apk", f"GRADLE={launcher}"], cwd=source, env=env, check=True)
    if not (work / APK).is_file():
        raise ValueError("Android release task did not produce the expected unsigned APK")
    if kit_inventory.verify(kit, digest) != commit or kit_source.verify(work, kit, built=source) != commit:
        raise ValueError("Android assembly changed the release kit or tracked source")


def _sandbox():
    if kit_inventory._host()[0] == "Darwin":
        return ["/usr/bin/sandbox-exec", "-p", ANDROID_SANDBOX]
    if kit_inventory.isolated_linux():
        # ip queries this process's network namespace. Mounted sysfs may
        # still describe the host loopback when only the net namespace changed.
        active = subprocess.check_output(["ip", "-o", "link", "show", "up", "dev", "lo"])
        if active.strip():
            return []
    # A private network namespace starts with loopback down. Gradle needs a
    # local socket for its daemon and file locks, even in offline mode.
    return ["unshare", "--user", "--map-root-user", "--net", "--", "/bin/sh", "-ec",
            'ip link set dev lo up; exec "$@"', "sh"]


def run(kit, digest, output, twice):
    roots = (output / "first", output / "second/deeper") if twice else (output,)
    for work in roots:
        subprocess.run([*_sandbox(), sys.executable, "-IB",
                        Path(__file__).resolve(), kit, digest, work],
                       cwd="/", env={"PATH": "/usr/bin:/bin:/usr/sbin:/sbin"}, check=True)
    if twice:
        compare = Path(__file__).resolve().parents[1] / "tests/check_android.py"
        subprocess.run([sys.executable, "-IB", compare, "--compare-unsigned", *(w / APK for w in roots)],
                       check=True)


if __name__ == "__main__":
    kit_arg, digest_arg, work_arg = sys.argv[1:]
    if kit_inventory._host()[0] == "Linux" and not kit_inventory.isolated_linux():
        raise ValueError("Android assembly requires an isolated loopback-only namespace")
    assemble(Path(kit_arg), digest_arg, Path(work_arg))
