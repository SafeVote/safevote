"""Check a complete offline release without executing the supplied build.

The caller verifies the kit inventory and source first. The release profile
tracks scripts/manifest.ts and the four browser entry points in build-current-web.ts.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import tarfile
from typing import NamedTuple, Optional

MAX_BYTES = 1024 * 1024
INSTALL_POLICY = "safevote-posix-1"
PACKAGES = ("@tailwindcss/cli", "esbuild", "esbuild-plugin-solid", "solid-js")
DESK = "build/SafeVote Desk.app"
WEB = ("build/web", "build/format2-voter", "build/organizer-review")
# The desktop web and organizer bundles copy these four tracked files verbatim.
# The organizer uses short aliases for the WOFF2s in its stylesheet.
WEB_FONTS = {
    "source-sans-3.woff2": "sans.woff2",
    "stix-two-text.woff2": "serif.woff2",
    "source-sans-3-LICENSE.txt": "source-sans-3-LICENSE.txt",
    "stix-two-text-LICENSE.txt": "stix-two-text-LICENSE.txt",
}


def _files(mac: bool) -> dict[str, set[str]]:
    # The Node producer discovers the web and desk trees recursively. Keep
    # their release inventory explicit here so even a signed manifest without
    # a local build cannot silently omit an interface, font or license.
    licenses = ("HACL-LICENSE", "KaRaMeL-NOTICE", "Lean-LICENSE", "Lean-LICENSES",
                "SafeVote-LICENSE", "VIR-LICENSE", "VIR-NOTICE", "lean4-hash-LICENSE")
    web = set()
    for folder, names in (
        ("web/licenses", licenses),
        ("web/remote", ("offline.html",)),
        ("web/scripts/dev", ("index.html", "app.js", "style.css")),
        ("web/ui/web", ("shadcn-solid-LICENSE.md",)),
        ("web/ui/web/fonts", WEB_FONTS.keys()),
        ("format2-voter", (*licenses, "app.js", "index.html", "style.css", "shadcn-solid-LICENSE.md")),
        ("organizer-review", (*WEB_FONTS.values(), "index.html", "organizer.js", "organizer.css",
                              "shadcn-solid-LICENSE.md")),
    ):
        web.update(f"build/{folder}/{name}" for name in names)
    suffix = "dylib" if mac else "so"
    files = {
        "web": web,
        "verifier": {".lake/build/bin/safevote"},
        "native": {f"build/lib{name}.{suffix}" for name in ("leanshared", "safevote")},
    }
    if mac:
        files["desk"] = {f"{DESK}/Contents/{name}" for name in (
            "Info.plist", "MacOS/SafeVoteDesk", "Resources/web/index.html", "_CodeSignature/CodeResources",
        )}
    return files


def _npm(kit: Path, node: str, target: str) -> str:
    # npm ships inside the authenticated Node release. Never run npm --version
    # on the reviewer's machine or take its version from the builder.
    name = f"node-v{node}-{target}"
    with tarfile.open(kit / "toolchain" / (name + ".tar.gz"), "r:gz") as archive:
        entry = archive.getmember(name + "/lib/node_modules/npm/package.json")
        if not entry.isfile() or entry.size > MAX_BYTES:
            raise ValueError("Invalid bundled npm metadata")
        with archive.extractfile(entry) as stream:
            return json.load(stream)["version"]


def _tools(root, kit, target, tools):
    mac = target.startswith("darwin-")
    keys = {*PACKAGES, "node", "npm", "lean", "lake", "lean clang"}
    if mac:
        keys.update(("macos sdk", "swift"))
    if (not isinstance(tools, dict) or set(tools) != keys or
            any(not isinstance(v, str) or not re.fullmatch(r"[!-~][ -~]{0,511}", v)
                for v in tools.values())):
        raise ValueError("Unexpected release tools")
    lock = json.loads((root / "package-lock.json").read_bytes())["packages"]
    node = (root / ".node-version").read_text().strip()
    lean = (root / "lean-toolchain").read_text().strip()
    release = r"[0-9]+\.[0-9]+\.[0-9]+"
    if not re.fullmatch(release, node) or not re.fullmatch("leanprover/lean4:v" + release, lean):
        raise ValueError("Invalid source toolchain pins")
    lean = lean.removeprefix("leanprover/lean4:v")
    revision = json.loads((kit / "wasm/inventory.json").read_bytes())["sources"]["lean4"]["commit"]
    if (tools["node"] != "v" + node or tools["npm"] != _npm(kit, node, target) or
            any(tools[name] != lock["node_modules/" + name]["version"] for name in PACKAGES)):
        raise ValueError("Node or npm tools differ from the approved kit")
    # Release-specific strings from include/lean/version.h in each pinned
    # archive and src/lake/Lake/Version.lean at the reviewed Lean revision.
    # Review both alongside the next Lean toolchain update.
    triples = {
        "darwin-arm64": "arm64-apple-darwin24.6.0",
        "darwin-x64": "x86_64-apple-darwin24.6.0",
        "linux-arm64": "aarch64-unknown-linux-gnu",
        "linux-x64": "x86_64-unknown-linux-gnu",
    }
    if (lean != "4.36.0" or not re.fullmatch(r"[a-f0-9]{40}", revision) or
            tools["lean"] != f"Lean (version {lean}, {triples[target]}, commit {revision}, Release)" or
            tools["lake"] != f"Lake version 5.0.0-src+{revision[:7]} (Lean version {lean})"):
        raise ValueError("Lean or Lake differs from the approved kit")
    # The manifest reports these compiler/SDK versions, but source pins do
    # not independently name their version strings. Check their form only.
    if not re.fullmatch(r"clang version [0-9]+(?:\.[0-9]+)+(?: .+)?", tools["lean clang"]):
        raise ValueError("Invalid Lean compiler version")
    if mac and (not re.fullmatch(r"[0-9]+(?:\.[0-9]+)+", tools["macos sdk"]) or
                not re.fullmatch(r"Apple Swift version [0-9]+(?:\.[0-9]+)+(?: .+)?", tools["swift"])):
        raise ValueError("Invalid Apple build tool versions")


class NativeInputs(NamedTuple):
    clang: str
    runtime_sha256: str


def hash_file(path: Path) -> str:
    if not stat.S_ISREG(path.lstat().st_mode):
        raise ValueError(f"Expected a regular release artifact: {path}")
    digest = hashlib.sha256()
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _permissions(info, owner_uid, name, kind):
    # Local pre-activation requirements. The build manifest records file hashes,
    # so do not infer an owner or a mode from the build machine.
    if info.st_uid != owner_uid:
        raise ValueError(f"unexpected installed owner: {name}")
    mode = stat.S_IMODE(info.st_mode)
    if mode & 0o7022 or not mode & stat.S_IRUSR:
        raise ValueError(f"unsafe installed permissions: {name}")
    if kind in ("directory", "program") and not mode & stat.S_IXUSR:
        raise ValueError(f"missing owner execute or search permission: {name}")
    if kind == "data" and mode & 0o111:
        raise ValueError(f"unexpected executable data: {name}")


def verify_installed(directory: Path, files: dict, owner_uid: int) -> int:
    """Compare a stopped, artifact-only POSIX tree with a verified manifest."""
    if os.name != "posix" or type(owner_uid) is not int or not 0 <= owner_uid < 0xffffffff:
        raise ValueError("expected a POSIX installation and numeric owner UID")
    expected = {Path(name): digest for part in files.values() for name, digest in part.items()}
    folders = {parent for name in expected for parent in name.parents}
    programs = {Path(".lake/build/bin/safevote"), Path(DESK) / "Contents/MacOS/SafeVoteDesk"}
    libraries = {Path(name) for name in files["native"]}
    count = len(expected)
    pending = [Path(".")]
    while pending:
        relative = pending.pop()
        folder = directory / relative
        info = folder.lstat()
        if not stat.S_ISDIR(info.st_mode):
            raise ValueError("expected a real installation directory")
        _permissions(info, owner_uid, relative, "directory")
        with os.scandir(folder) as entries:
            for entry in entries:
                name = relative / entry.name
                if name in folders:
                    pending.append(name)
                    continue
                if name not in expected:
                    raise ValueError("unexpected installed path")
                info = entry.stat(follow_symlinks=False)
                if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                    raise ValueError(f"expected a single-link regular artifact: {name}")
                kind = "program" if name in programs else "library" if name in libraries else "data"
                _permissions(info, owner_uid, name, kind)
                if hash_file(directory / name) != expected.pop(name):
                    raise ValueError(f"installed artifact SHA-256 mismatch: {name}")
    if expected:
        raise ValueError(f"missing installed artifact: {min(expected)}")
    return count


def _artifacts(built, files):
    # Walk only known output roots. Reject symbolic links at every level,
    # including the intermediate .lake and build directories.
    for folder in ("", ".lake", ".lake/build", ".lake/build/bin", "build"):
        if not stat.S_ISDIR((built / folder).lstat().st_mode):
            raise ValueError(f"Expected a release directory: {folder}")
    for part, entries in files.items():
        if part in ("web", "desk"):
            pending = [built / name for name in (WEB if part == "web" else (DESK,))]
            actual = set()
            while pending:
                folder = pending.pop()
                if not stat.S_ISDIR(folder.lstat().st_mode):
                    raise ValueError(f"Expected a release directory: {folder}")
                for path in folder.iterdir():
                    if stat.S_ISDIR(path.lstat().st_mode):
                        pending.append(path)
                    else:
                        actual.add(path.relative_to(built).as_posix())
            if actual != set(entries):
                raise ValueError(f"Unexpected {part} release files")
        for name, digest in entries.items():
            if hash_file(built / name) != digest:
                raise ValueError(f"Release artifact SHA-256 mismatch: {name}")


def verify(root: Path, kit: Path, manifest: bytes, commit: str,
           built: Optional[Path] = None, native: Optional[NativeInputs] = None) -> None:
    """Validate the exact manifest bytes, optionally rehashing the local build."""
    if not isinstance(manifest, bytes) or not 0 < len(manifest) <= MAX_BYTES:
        raise ValueError("Invalid release manifest size")
    try:
        inventory = json.loads((kit / "inventory.json").read_bytes())
        system = {"Linux": "linux", "Darwin": "darwin"}[inventory["platform"]]
        cpu = {"x86_64": "x64", "arm64": "arm64"}[inventory["arch"]]
        target = system + "-" + cpu
        if inventory["commit"] != commit or not re.fullmatch(r"(?:[a-f0-9]{40}|[a-f0-9]{64})", commit):
            raise ValueError("Wrong release commit")
        report = json.loads(manifest.decode("utf-8"))
        tools, files = report["tools"], report["files"]
        expected = _files(system == "darwin")
        if not isinstance(files, dict) or set(files) != set(expected):
            raise ValueError("Unexpected release parts")
        for part, names in expected.items():
            entries = files[part]
            if (not isinstance(entries, dict) or set(entries) != names or
                    any(not isinstance(v, str) or not re.fullmatch(r"[a-f0-9]{64}", v)
                        for v in entries.values())):
                raise ValueError(f"Invalid {part} release files")
        for name, alias in WEB_FONTS.items():
            digest = hash_file(root / "ui/web/fonts" / name)
            for copy in (f"build/web/ui/web/fonts/{name}", f"build/organizer-review/{alias}"):
                if files["web"][copy] != digest:
                    raise ValueError(f"Font or notice differs from the approved source: {copy}")
        _tools(root, kit, target, tools)
        # Only the isolated builder has a freshly extracted, authenticated
        # toolchain. Attestation review must never execute a supplied compiler.
        if native is not None:
            suffix = "dylib" if system == "darwin" else "so"
            if tools["lean clang"] != native.clang:
                raise ValueError("Lean compiler version differs from the prepared toolchain")
            if files["native"][f"build/libleanshared.{suffix}"] != native.runtime_sha256:
                raise ValueError("Lean runtime SHA-256 differs from the prepared toolchain")
        # Reconstruct the exact key order and UTF-8 encoding of manifest.ts.
        # This rejects duplicate keys, extra fields and alternative spellings.
        canonical = dict(format="safevote-build-1", commit=commit, platform=target,
                         tools=dict(sorted(tools.items())),
                         files={k: dict(sorted(files[k].items())) for k in expected})
        if "reactors" in report:
            import kit_reactors
            canonical["reactors"] = kit_reactors.records(report["reactors"])
        if manifest != (json.dumps(canonical, indent=2) + "\n").encode():
            raise ValueError("Release manifest differs from the expected target or canonical format")
    except (KeyError, TypeError, RecursionError, tarfile.TarError) as error:
        raise ValueError("Malformed release manifest or kit metadata") from error
    if built is not None:
        _artifacts(built, files)
