"""Synthetic Docker-save tar archives. No network, daemon, build or image needed."""

import gzip
import hashlib
import io
import json
from pathlib import Path
import runpy
import tarfile
import tempfile
import unittest
from unittest.mock import patch


CHECK = runpy.run_path(str(Path(__file__).with_name("image_contents.py")))
hash256 = lambda data: hashlib.sha256(data).hexdigest()


def add(tar, name, contents=b"", *, kind=tarfile.REGTYPE, mode=0o644, uid=0, gid=0, pax=None):
    item = tarfile.TarInfo(name)
    item.type, item.mode, item.uid, item.gid = kind, mode, uid, gid
    item.pax_headers = pax or {}
    if kind in (tarfile.LNKTYPE, tarfile.SYMTYPE):
        item.linkname = "/usr/bin/node"
    item.size = len(contents)
    tar.addfile(item, io.BytesIO(contents))


def directory(name, mode=0o755, uid=0, gid=0):
    return name, dict(kind=tarfile.DIRTYPE, mode=mode, uid=uid, gid=gid)


def file(name, contents=b"package", **kwargs):
    return name, dict(contents=contents, **kwargs)


def archive(path, layers):
    ids, names = [], []
    with tarfile.open(path, "w") as out:
        for i, members in enumerate(layers):
            raw = io.BytesIO()
            with tarfile.open(fileobj=raw, mode="w") as tar:
                for name, attrs in members:
                    add(tar, name, **attrs)
            data = raw.getvalue()
            ids.append("sha256:" + hash256(data))
            stored = gzip.compress(data) if i % 2 else data
            names.append("blobs/sha256/" + hash256(stored))
            add(out, names[-1], stored)
        add(out, "manifest.json", json.dumps([{"Layers": names}]).encode())
    return ids


class ImageContents(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.app = self.root / "approved"
        self.pkg = self.root / "package"
        for path in (self.app, self.pkg):
            path.mkdir()
            (path / "cmd").write_bytes(b"package" if path == self.pkg else b"untrusted")
            (path / "cmd").chmod(0o644)
        self.saved = self.root / "save.tar"
        self.base = [directory("."), directory("usr"), file("usr/pinned")]
        self.app_layer = [directory("app"), file("app/cmd")]
        self.data_layer = [directory("data", 0o700, 1000, 1000)]

    def verify(self, target, layers, *, wrong_base=False, bad_digest=False):
        expected = CHECK["application"](self.app, self.pkg, target, self.root)
        ids = archive(self.saved, layers)
        base = ids[:1] if not wrong_base else ids[-1:]
        if bad_digest:
            ids[-1] = "sha256:" + "0" * 64
        CHECK["check_save"](self.saved, base, ids, expected)

    def test_expected_roles_and_pins(self):
        self.verify("poll", [self.base, self.app_layer, self.data_layer])
        self.verify("provision", [self.base, self.app_layer])
        self.assertTrue(CHECK["pin"]("Dockerfile", r"^ARG NODE_IMAGE=(\S+)$").startswith("node:"))
        self.assertTrue(CHECK["pin"]("compose.yaml", r"^    image: (postgres:\S+)$").startswith("postgres:"))

    def test_checkout_provision_sources(self):
        scope = "deploy/postgres/002_format2.sql"
        for base, data in [(self.root, b"trusted"), (self.app, b"other")]:
            (base / scope).parent.mkdir(parents=True)
            (base / scope).write_bytes(data)
            (base / scope).chmod(0o644)
        dirs = [directory("app/deploy"), directory("app/deploy/postgres")]
        self.verify("provision", [self.base, self.app_layer + dirs + [file("app/"+scope, b"trusted")]])
        with self.assertRaisesRegex(ValueError, "unexpected bytes"):
            self.verify("provision", [self.base, self.app_layer + dirs + [file("app/"+scope, b"other")]])

    def test_role_required_data_owner_and_permissions(self):
        for layers, error in [
            ([self.base, self.app_layer], "missing image change: data"),
            ([self.base, self.app_layer, [directory("data", 0o755, 1000, 1000)]], "permissions"),
            ([self.base, self.app_layer, [directory("data", 0o700, 1000, 0)]], "permissions"),
            ([self.base, self.data_layer], "missing image change: app"),
        ]:
            with self.subTest(error=error, layers=layers), self.assertRaisesRegex(ValueError, error):
                self.verify("poll", layers)
        with self.assertRaisesRegex(ValueError, "unexpected image change: data"):
            self.verify("provision", [self.base, self.app_layer, self.data_layer])

    def test_no_changes_outside_app_even_if_a_later_layer_restores_them(self):
        for change in [file("usr/pinned", b"different"), file("usr/.wh.pinned"),
                       file(".wh..wh..opq"), file("home/node/.unexpected"), directory(".")]:
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, "ambiguous|unexpected"):
                self.verify("poll", [self.base, [change], [file("usr/pinned")],
                                     self.app_layer, self.data_layer])

    def test_substitution_even_with_exact_filename_or_final_contents(self):
        for entry in [file("app/cmd", b"untrusted"), file("app/cmd", uid=1000),
                      file("app/cmd", mode=0o4755), file("app/cmd", pax={"SCHILY.xattr.security.capability":"x"}),
                      file("app/cmd", b"", kind=tarfile.LNKTYPE),
                      file("app/cmd", b"", kind=tarfile.SYMTYPE),
                      file("app/cmd", b"", kind=tarfile.CHRTYPE), file("app/../usr/pinned"),
                      file("app/.secret")]:
            with self.subTest(entry=entry), self.assertRaises(ValueError):
                self.verify("poll", [self.base, [entry], self.app_layer, self.data_layer])

    def test_base_identity_bytes_and_namespaces(self):
        for kwargs in [{"wrong_base": True}, {"bad_digest": True}]:
            with self.subTest(kwargs=kwargs), self.assertRaisesRegex(ValueError, "wrong"):
                self.verify("poll", [self.base, self.app_layer, self.data_layer], **kwargs)
        with self.assertRaisesRegex(ValueError, "base occupies"):
            self.verify("provision", [self.base + [directory("app")], self.app_layer])

    def test_database_compares_actual_container_to_scoped_pin(self):
        image = "sha256:" + "1" * 64
        identity = "2" * 64
        for other in [image, "sha256:" + "3" * 64]:
            def inspect(kind, name):
                self.assertEqual(kind, "container")
                return {"Image": image if name == identity else other}
            def created(reference):
                self.assertTrue(reference.startswith("postgres:17."))
                return "fresh-container"
            removed = []
            with patch.dict(CHECK["check"].__globals__, inspect=inspect, created_image=created,
                            remove_container=removed.append):
                if other == image:
                    CHECK["check"]("postgres", identity)
                else:
                    with self.assertRaisesRegex(ValueError, "different PostgreSQL"):
                        CHECK["check"]("postgres", identity)
            self.assertEqual(removed, ["fresh-container"])


if __name__ == "__main__":
    unittest.main()
