"""Restore and compare the exact tree of a digest-pinned Playwright browser ZIP."""
from contextlib import contextmanager
import os
from pathlib import Path, PureWindowsPath
import shutil
import stat
import zipfile
import zlib

MAX_ZIP = 512 << 20
MAX_TOTAL = 1 << 30
MAX_FILE = 512 << 20
MAX_ENTRIES = 20000
BLOCK = 1 << 20


def _component(part):
    return (0 < len(part) <= 255 and part.isascii() and part.isprintable()
            and not part.endswith((" ", ".")) and not PureWindowsPath(part).is_reserved()
            and not any(c in '<>:"\\|?*' for c in part))


def _parts(name):
    pieces = name.split("/")
    if len(name) > 4096 or len(pieces) > 64 or not all(_component(s) for s in pieces):
        raise ValueError(f"Invalid browser ZIP path: {name!r}")
    return tuple(pieces)


def _check_links(tree, links):
    # Resolve against the inventory, processing .. *after* any earlier link.
    resolved = {}

    def resolve(path, active):
        if path in resolved:
            return resolved[path]
        if path in active or len(active) >= 40:
            raise ValueError(f"Cyclic or too-deep browser link: {path!r}")
        target = links[path]
        parts = target.split("/")
        if len(parts) > 64 or not all(s in (".", "..") or _component(s) for s in parts):
            raise ValueError(f"Invalid browser link target: {target!r}")
        current = path[:-1]
        hops = 1
        for s in parts:
            if tree.get(current) != "dir":
                raise ValueError(f"Browser link crosses a non-directory: {target!r}")
            if s == "..":
                if not current:
                    raise ValueError(f"Browser link escapes tree: {target!r}")
                current = current[:-1]
            elif s != ".":
                current += (s,)
                if current in links:
                    current, count = resolve(current, active | {path})
                    hops += count
                    if hops > 40:
                        raise ValueError(f"Browser link chain is too deep: {target!r}")
        if current not in tree or (tree[current] == "dir" and path[:len(current)] == current):
            raise ValueError(f"Missing or recursive browser link target: {target!r}")
        resolved[path] = (current, hops)
        return resolved[path]

    for path in links:
        resolve(path, set())


def _inventory(source):
    members = source.infolist()
    total = sum(i.file_size for i in members)
    if not 0 < len(members) <= MAX_ENTRIES or total > MAX_TOTAL:
        raise ValueError("Browser ZIP exceeds size or entry limits")
    tree = {(): "dir"}
    seen = set()
    spellings = {}
    files = {}
    links = {}
    for i in members:
        kind = stat.S_IFMT(i.external_attr >> 16)
        if (i.file_size > MAX_FILE or i.flag_bits & 1 or i.orig_filename != i.filename
                or i.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)):
            raise ValueError(f"Unsupported browser ZIP entry: {i.orig_filename!r}")
        if i.is_dir():
            if kind not in (0, stat.S_IFDIR) or i.file_size or source.read(i):
                raise ValueError(f"Invalid browser ZIP directory: {i.filename!r}")
            entry = "dir"
        elif kind == stat.S_IFLNK:
            if not 0 < i.file_size <= 4096:
                raise ValueError("Invalid browser ZIP link size")
            entry = "link"
        elif kind in (0, stat.S_IFREG) and not i.external_attr & 0x10:
            entry = "file"
        else:
            raise ValueError(f"Unsupported browser ZIP file type: {i.filename!r}")
        path = _parts(i.filename[:-1] if entry == "dir" else i.filename)
        if path in seen:
            raise ValueError(f"Duplicate browser ZIP entry: {i.filename!r}")
        seen.add(path)
        for depth in range(1, len(path) + 1):
            prefix = path[:depth]
            folded = tuple(s.lower() for s in prefix)
            kind_at_prefix = entry if depth == len(path) else "dir"
            if (spellings.setdefault(folded, prefix) != prefix
                    or tree.setdefault(prefix, kind_at_prefix) != kind_at_prefix):
                raise ValueError(f"Conflicting browser ZIP paths: {i.filename!r}")
        if entry == "file":
            files[path] = i
        elif entry == "link":
            links[path] = source.read(i).decode("ascii")
    if not files:
        raise ValueError("Browser ZIP has no files")
    _check_links(tree, links)
    return tree, files, links


@contextmanager
def _open(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as raw:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_ZIP:
            raise ValueError("Expected a bounded, regular browser ZIP")
        try:
            with zipfile.ZipFile(raw) as source:
                yield source
        except (zipfile.BadZipFile, zlib.error, EOFError) as exc:
            raise ValueError("Invalid browser ZIP encoding") from exc


def _file_mode(info):
    return 0o755 if (info.external_attr >> 16) & 0o111 else 0o644


def restore(zip_path: Path, destination: Path) -> None:
    """Create a new tree. All regular files are written before creating links."""
    with _open(zip_path) as source:
        tree, files, links = _inventory(source)
        destination.mkdir(mode=0o700)
        try:
            for path, kind in sorted(tree.items()):
                if path and kind == "dir":
                    folder = destination.joinpath(*path)
                    folder.mkdir(mode=0o700)
                    folder.chmod(0o755)
            for path, info in files.items():
                target = destination.joinpath(*path)
                with source.open(info) as src, target.open("xb") as dst:
                    shutil.copyfileobj(src, dst, BLOCK)
                    if dst.tell() != info.file_size:
                        raise ValueError(f"Incomplete browser ZIP entry: {info.filename!r}")
                target.chmod(_file_mode(info))
            for path, link in links.items():
                destination.joinpath(*path).symlink_to(link)
            destination.chmod(0o755)
        except BaseException:
            shutil.rmtree(destination)
            raise


def verify(zip_path: Path, destination: Path) -> None:
    """Check every installed name, regular-file byte and mode, and symlink target."""
    with _open(zip_path) as source:
        tree, files, links = _inventory(source)
        pending = [()]
        seen = set()
        while pending:
            path = pending.pop()
            item = destination.joinpath(*path)
            mode = item.lstat().st_mode
            kind = tree.get(path)
            if kind == "dir" and stat.S_ISDIR(mode) and stat.S_IMODE(mode) == 0o755:
                pending.extend(path + (child.name,) for child in item.iterdir())
            elif kind == "link" and stat.S_ISLNK(mode) and os.readlink(item) == links[path]:
                pass
            elif kind == "file" and stat.S_ISREG(mode) and stat.S_IMODE(mode) == _file_mode(files[path]):
                info = files[path]
                if item.stat().st_size != info.file_size:
                    raise ValueError(f"Installed browser file size differs: {item}")
                with source.open(info) as original, item.open("rb") as installed:
                    for block in iter(lambda: original.read(BLOCK), b""):
                        if installed.read(len(block)) != block:
                            raise ValueError(f"Installed browser file differs: {item}")
                    if installed.read(1):
                        raise ValueError(f"Installed browser file has trailing bytes: {item}")
            else:
                raise ValueError(f"Unexpected browser entry, mode or link: {item}")
            seen.add(path)
        if seen != tree.keys():
            raise ValueError("Incomplete installed browser tree")
