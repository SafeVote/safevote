"""Check local Linux Docker images without running them or unpacking their layers.

The trusted daemon resolves the two digest pins. An image inherits the Node
filesystem only if its ordered uncompressed layer digests share that entire
prefix. Inspect every extra layer, including changes hidden by later layers.
The caller already checked the candidate /app names against image-files.ts.
"""

import gzip
import hashlib
import json
from pathlib import Path
import re
import stat
import subprocess
import sys
import tarfile
import tempfile


HERE = Path(__file__).resolve().parent
OWNER_FILES = {"deploy/postgres/002_format2.sql", "deploy/postgres/provision-poll.ts"}
ID = r"sha256:[a-f0-9]{64}"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def pin(file, pattern):
    [reference] = re.findall(pattern, (HERE / file).read_text(), re.MULTILINE)
    require(re.fullmatch(r"[a-z]+:[\w.-]+@" + ID, reference), "invalid base pin")
    return reference


def node_reference():
    return pin("Dockerfile", r"^ARG NODE_IMAGE=(\S+)$")


def inspect(kind, name):
    [info] = json.loads(subprocess.check_output(["docker", kind, "inspect", name]))
    return info


def created_image(reference):
    # A container resolves one platform. Comparing container image IDs avoids
    # conflating the multi-platform index digest and its selected config ID.
    return subprocess.check_output(
        ["docker", "create", "--pull=never", reference], text=True,
    ).strip()


def remove_container(container):
    subprocess.run(["docker", "rm", "-v", container], check=True, stdout=subprocess.DEVNULL)


def digest(stream):
    h = hashlib.sha256()
    for data in iter(lambda: stream.read(1024 * 1024), b""):
        h.update(data)
    return h.hexdigest()


def application(approved, package, target, checkout):
    """Inventory supplies names only. Never use candidate bytes as expected bytes."""
    entries = {"app": ("dir", 0o755, 0, 0)}
    for path in approved.rglob("*"):
        name = path.relative_to(approved).as_posix()
        mode = path.lstat().st_mode
        if stat.S_ISDIR(mode):
            entries["app/" + name] = ("dir", 0o755, 0, 0)
            continue
        require(stat.S_ISREG(mode), f"unexpected application entry: {name}")
        source = checkout if target == "provision" and name in OWNER_FILES else package
        expected = source / name
        require(stat.S_ISREG(expected.lstat().st_mode), f"missing package file: {name}")
        with expected.open("rb") as file:
            entries["app/" + name] = ("file", stat.S_IMODE(expected.stat().st_mode),
                                      0, 0, digest(file))
    require(any(row[0] == "file" for row in entries.values()), "empty application")
    if target == "poll":
        entries["data"] = ("dir", 0o700, 1000, 1000)
    return entries


def check_layer(layer, base, expected, found):
    for member in layer:
        if base and member.name in (".", "./") and member.isdir():
            continue
        name = member.name.removeprefix("./")
        require(name and not any(p in ("", ".", "..") for p in name.split("/")),
                f"ambiguous layer path: {member.name!r}")
        if base:
            require(name.split("/")[0] not in ("app", "data"), f"base occupies {name}")
            continue
        require(name in expected, f"unexpected image change: {name}")
        # Tar times and textual owner names are not filesystem policy. Refuse
        # extra metadata (including xattrs, ACLs and Linux capabilities).
        allowed = {"path", "size", "uid", "gid", "uname", "gname", "atime", "mtime", "ctime"}
        require(member.pax_headers.keys() <= allowed, f"extra attributes: {name}")
        attrs = (member.mode, member.uid, member.gid)
        if member.isdir():
            require(member.size == 0, f"nonempty directory header: {name}")
            row = ("dir", *attrs)
        else:
            require(member.isreg() and member.sparse is None and name not in found,
                    f"unexpected type or repeated file: {name}")
            with layer.extractfile(member) as data:
                row = ("file", *attrs, digest(data))
        require(row == expected[name], f"unexpected bytes or permissions: {name}")
        found.add(name)


def check_save(path, base, actual, expected):
    """Docker save has a manifest.json for classic and OCI-backed image stores."""
    require(base and actual[:len(base)] == base and len(actual) > len(base),
            "wrong pinned base or missing application layers")
    found = set()
    with tarfile.open(path, "r:") as archive:
        with archive.extractfile("manifest.json") as f:
            [image] = json.load(f)
        require(len(image["Layers"]) == len(actual), "wrong layer count")
        for i, (name, wanted) in enumerate(zip(image["Layers"], actual)):
            entry = archive.getmember(name)
            require(entry.isreg(), "invalid layer record")
            with archive.extractfile(entry) as raw, tempfile.TemporaryFile() as plain:
                compressed = raw.read(2) == b"\x1f\x8b"
                raw.seek(0)
                stream = gzip.GzipFile(fileobj=raw) if compressed else raw
                h = hashlib.sha256()
                for block in iter(lambda: stream.read(1024 * 1024), b""):
                    plain.write(block)
                    h.update(block)
                require("sha256:" + h.hexdigest() == wanted, "wrong layer digest")
                plain.seek(0)
                with tarfile.open(fileobj=plain, mode="r:") as layer:
                    check_layer(layer, i < len(base), expected, found)
    missing = expected.keys() - found
    if missing:
        raise ValueError("missing image change: " + min(missing))


def check(target, container, approved=None):
    require(re.fullmatch("[a-f0-9]{64}", container), "invalid container ID")
    image = inspect("container", container)["Image"]
    require(re.fullmatch(ID, image), "invalid image ID")
    if target == "postgres":
        reference = pin("compose.yaml", r"^    image: (postgres:\S+)$")
        ref = created_image(reference)
        try:
            require(image == inspect("container", ref)["Image"], "different PostgreSQL image")
        finally:
            remove_container(ref)
        print(f"PostgreSQL image matches {reference}: {image}")
        return
    reference = node_reference()
    node = inspect("image", reference)
    candidate = inspect("image", image)
    require(node["Os"] == candidate["Os"] == "linux" and
            node["Architecture"] == candidate["Architecture"], "wrong platform")
    base = node["RootFS"]["Layers"]
    actual = candidate["RootFS"]["Layers"]
    with tempfile.TemporaryDirectory(prefix="safevote-image-") as directory:
        folder = Path(directory)
        package = folder / "package"
        # Copy the separate pollpackage build stage, never the final image.
        ref = created_image("safevote-pollpackage:local")
        try:
            package_id = inspect("container", ref)["Image"]
            require(package_id != image, "reference is the candidate image")
            subprocess.run(["docker", "cp", ref + ":/poll", str(package)], check=True)
        finally:
            remove_container(ref)
        expected = application(approved, package, target, HERE.parents[1])
        archive = folder / "image.tar"
        subprocess.run(["docker", "image", "save", "--platform",
                        "linux/" + candidate["Architecture"], "-o", str(archive), image], check=True)
        check_save(archive, base, actual, expected)
    print(f"{target} {image}: {len(base)} pinned layers from {reference}, "
          f"{len(actual) - len(base)} added layers, {len(expected)} checked paths against {package_id}")


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["--node-base"]:
            print(node_reference())
        elif len(sys.argv) == 3 and sys.argv[1] == "postgres":
            check("postgres", sys.argv[2])
        elif len(sys.argv) == 4 and sys.argv[1] in ("poll", "provision"):
            check(sys.argv[1], sys.argv[2], Path(sys.argv[3]))
        else:
            sys.exit("Expected --node-base, postgres CONTAINER or (poll|provision) CONTAINER CHECKED_APP")
    except (OSError, subprocess.CalledProcessError, tarfile.TarError, ValueError, KeyError) as error:
        sys.exit(f"Image contents check failed: {error}")
