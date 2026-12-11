"""Export tracked Git blobs once and unpack the inventoried source without Git."""
from contextlib import contextmanager, ExitStack
import hashlib
import os
from pathlib import Path
import posixpath
import re
import shutil
import stat
import subprocess
import tarfile
import unicodedata


def _git(root, *args):
    return ["git", "--no-replace-objects", "-C", str(root), *args]


def _clean_head(root):
    commit = subprocess.check_output(_git(root, "rev-parse", "--verify", "HEAD^{commit}"))
    if subprocess.check_output(_git(root, "rev-parse", "--show-prefix")).strip():
        raise ValueError("Expected the root of the source checkout")
    if subprocess.check_output(_git(root, "status", "--porcelain=v1", "-z",
                                    "--untracked-files=all", "--ignore-submodules=none")):
        raise ValueError("Source checkout is dirty, including untracked files")
    return commit.decode("ascii").strip()


def _write(root, path, commit):
    # Unlike git archive, read every tracked blob without export-ignore,
    # export-subst, checkout filters, local permissions or timestamps.
    tree = subprocess.check_output(_git(root, "ls-tree", "-rz", "--full-tree", commit))
    with tarfile.open(path, "x:", format=tarfile.PAX_FORMAT, encoding="utf-8", errors="strict",
                      pax_headers={"comment": commit}) as archive, subprocess.Popen(
            _git(root, "cat-file", "--batch"), stdin=subprocess.PIPE,
            stdout=subprocess.PIPE) as blobs:
        for entry in tree.split(b"\0")[:-1]:
            header, name = entry.split(b"\t", 1)
            mode, kind, oid = header.split()
            if mode == b"160000":
                raise ValueError("Source kit does not support Git submodules")
            if kind != b"blob" or mode not in (b"100644", b"100755", b"120000"):
                raise ValueError("Unsupported Git tree entry")
            blobs.stdin.write(oid + b"\n")
            blobs.stdin.flush()
            found, kind, length = blobs.stdout.readline().split()
            if found != oid or kind != b"blob":
                raise ValueError("Unexpected Git blob")
            member = tarfile.TarInfo(name.decode("utf-8"))
            if mode == b"120000":
                member.type = tarfile.SYMTYPE
                member.mode = 0o777
                member.linkname = blobs.stdout.read(int(length)).decode("utf-8")
                archive.addfile(member)
            else:
                member.mode = 0o755 if mode == b"100755" else 0o644
                member.size = int(length)
                archive.addfile(member, blobs.stdout)
            if blobs.stdout.read(1) != b"\n":
                raise ValueError("Incomplete Git blob")
        blobs.stdin.close()
        if blobs.wait():
            raise ValueError("Could not export Git blobs")


def acquire(root: Path, kit: Path) -> str:
    """Require a clean checkout and create a new source directory in the kit."""
    commit = _clean_head(root)
    source = kit / "source"
    source.mkdir()
    try:
        raw = subprocess.check_output(_git(root, "cat-file", "commit", commit))
        (source / "commit.raw").write_bytes(raw)
        _write(root, source / "source.tar", commit)
        (source / "commit").write_bytes((commit + "\n").encode("ascii"))
        if _clean_head(root) != commit:
            raise ValueError("Source commit changed during acquisition")
        return verify(root, kit)
    except BaseException:
        shutil.rmtree(source)
        raise


def _check_members(archive):
    # Only Git leaves are stored. Reject ambiguous aliases even on a host
    # whose filesystem distinguishes case and Unicode normalization.
    names = set()
    directories = set()
    files = set()
    links = []
    for member in archive:
        name = member.name
        parts = name.split("/")
        if ("\\" in name or ":" in name or "\0" in name or
                any(p.casefold() in ("", ".", "..", ".git") for p in parts)):
            raise ValueError(f"Unsafe source path: {name!r}")
        folded = unicodedata.normalize("NFD", name).casefold()
        if folded in names:
            raise ValueError(f"Duplicate source path: {name!r}")
        names.add(folded)
        directories.update(folded[:i] for i, char in enumerate(folded) if char == "/")
        if (member.type == tarfile.REGTYPE and member.mode in (0o644, 0o755)
                and member.size >= 0 and not member.issparse()):
            files.add(name)
        elif member.issym() and member.size == 0 and member.mode == 0o777:
            links.append(member)
        else:
            raise ValueError(f"Unexpected source member: {name!r}")
    if not names or names.intersection(directories):
        raise ValueError("Empty source or file used as a directory")
    for link in links:
        # Only direct relative links to another tracked regular file. A link
        # cannot be a parent, a chain, a dangling name or an escape.
        parent = posixpath.dirname(link.name) or "."
        target = posixpath.normpath(posixpath.join(parent, link.linkname))
        if target not in files or link.linkname != posixpath.relpath(target, parent):
            raise ValueError(f"Unsafe source symlink: {link.name!r}")
    # tarfile accepts early EOF and otherwise ignores data after the end marker.
    archive.fileobj.seek(archive.offset)
    tail = archive.fileobj.read(tarfile.RECORDSIZE + 2 * tarfile.BLOCKSIZE)
    if len(tail) < 2 * tarfile.BLOCKSIZE or any(tail) or archive.fileobj.read(1):
        raise ValueError("Invalid source archive ending")


def _object_id(algorithm, kind, data):
    header = kind + b" %d\0" % len(data)
    return hashlib.new(algorithm, header + data).digest()


def _tree_id(algorithm, archive):
    """Reconstruct Git trees from verified leaf paths, without a checkout or index."""
    trees = {b"": []}
    for member in archive.getmembers():
        parent, _, name = member.name.encode("utf-8").rpartition(b"/")
        folder = parent
        while folder not in trees:
            trees[folder] = []
            folder = folder.rpartition(b"/")[0]
        if member.issym():
            mode = b"120000"
            oid = _object_id(algorithm, b"blob", member.linkname.encode("utf-8"))
        else:
            mode = b"100755" if member.mode == 0o755 else b"100644"
            digest = hashlib.new(algorithm, b"blob %d\0" % member.size)
            with archive.extractfile(member) as stream:
                for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                    digest.update(chunk)
            oid = digest.digest()
        trees[parent].append((name, mode + b" " + name + b"\0" + oid))

    # Reverse path order visits children first. Git sorts a directory as
    # though its name ends in '/', but stores only the bare component.
    for path in sorted(trees, reverse=True):
        data = b"".join(entry for _, entry in sorted(trees[path]))
        oid = _object_id(algorithm, b"tree", data)
        if not path:
            return oid
        parent, _, name = path.rpartition(b"/")
        trees[parent].append((name + b"/", b"40000 " + name + b"\0" + oid))


@contextmanager
def _checked(kit):
    source = kit / "source"
    marker, body, path = source / "commit", source / "commit.raw", source / "source.tar"
    if source.is_symlink() or any(p.is_symlink() or not p.is_file() for p in (marker, body, path)):
        raise ValueError("Expected regular source kit files")
    raw = marker.read_bytes()
    if not re.fullmatch(rb"(?:[0-9a-f]{40}|[0-9a-f]{64})\n", raw):
        raise ValueError("Invalid source commit")
    commit = raw[:-1].decode("ascii")
    algorithm = "sha1" if len(commit) == 40 else "sha256"
    contents = body.read_bytes()
    if _object_id(algorithm, b"commit", contents).hex() != commit:
        raise ValueError("Source commit object mismatch")
    tree, newline, _ = contents.partition(b"\n")
    if not newline or not re.fullmatch(rb"tree [0-9a-f]{%d}" % len(commit), tree):
        raise ValueError("Invalid source commit tree")
    try:
        with tarfile.open(path, "r:", encoding="utf-8", errors="strict") as archive:
            _check_members(archive)
            if archive.pax_headers != {"comment": commit}:
                raise ValueError("Source archive commit mismatch")
            if _tree_id(algorithm, archive) != bytes.fromhex(tree[5:].decode("ascii")):
                raise ValueError("Source Git tree mismatch")
            yield commit, archive
    except tarfile.TarError as error:
        raise ValueError("Invalid source archive") from error


def _matches(built, member, archive):
    # Walk only tracked paths, never following a substituted source directory.
    # Generated build outputs and package trees may coexist with these files.
    with ExitStack() as stack:
        parent = None
        *folders, leaf = member.name.split("/")
        for folder in (built, *folders):
            parent = os.open(folder, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
            stack.callback(os.close, parent)
        info = os.stat(leaf, dir_fd=parent, follow_symlinks=False)
        if member.issym():
            return stat.S_ISLNK(info.st_mode) and os.readlink(leaf, dir_fd=parent) == member.linkname
        if (not stat.S_ISREG(info.st_mode) or info.st_size != member.size or
                (info.st_mode ^ member.mode) & stat.S_IXUSR):
            return False
        fd = os.open(leaf, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
        with os.fdopen(fd, "rb") as actual, archive.extractfile(member) as expected:
            for chunk in iter(lambda: expected.read(1024 * 1024), b""):
                if actual.read(len(chunk)) != chunk:
                    return False
            return not actual.read(1)


def verify(root: Path, kit: Path, *, built=None) -> str:
    """Check the archived Git tree and, when present, its tracked build inputs."""
    with _checked(kit) as (commit, archive):
        if built is not None:
            for member in archive.getmembers():
                try:
                    if _matches(built, member, archive):
                        continue
                except OSError as error:
                    raise ValueError(f"Cannot read tracked build input: {member.name}") from error
                raise ValueError(f"Changed tracked build input: {member.name}")
        return commit


def prepare(root: Path, kit: Path, work: Path) -> Path:
    """Export into a fresh private directory. Never extract through a link."""
    dest = work / "source"
    with _checked(kit) as (_, archive):
        dest.mkdir(mode=0o700)
        try:
            links = []
            for member in archive.getmembers():
                path = dest / member.name
                path.parent.mkdir(parents=True, exist_ok=True)
                if member.issym():
                    links.append((path, member.linkname))
                else:
                    with archive.extractfile(member) as data, path.open("xb") as out:
                        shutil.copyfileobj(data, out)
                    path.chmod(member.mode)
            for path, target in links:
                path.symlink_to(target)
        except BaseException:
            shutil.rmtree(dest)
            raise
    return dest
