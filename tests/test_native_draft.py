"""Synthetic, in-memory tests of the private, test-election-only C interface."""
import base64
import ctypes as c
import json
import subprocess
import sys
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LIB = ROOT / "build" / ("libsafevote.dylib" if sys.platform == "darwin" else "libsafevote.so")
P, N = c.c_void_p, c.c_size_t
OUTPUTS = [c.POINTER(P), c.POINTER(N)]
BEGIN = ("pin", "code", "handle", "credential", "seed", "choices", "evidence")
SELECT = ("pin", "code", "handle", "credential", "seed", "selection", "evidence")
PRESENT = ("pin", "code", "handle", "credential", "evidence")
REFRESH = PRESENT + ("nextEvidence",)
REISSUE = REFRESH + ("replacement",)
FINISH = ("pin", "code", "evidence", "signature")
ARGUMENT, TOO_LARGE = 1, 2
CONSUMED = b"refuse session.consumed"


def fixture():
    # No fixture data in process arguments, environment variables or files.
    source = b"""
import {amendmentPractice, draftFixture, reissuePractice} from "./tests/draft-fixture.ts";
const changed = amendmentPractice();
const frames = {...draftFixture(), quietHandle: changed.handle, quietCredential: changed.credential,
                before: changed.evidence, after: changed.next};
const encode = (sample) =>
  Object.fromEntries(Object.entries(sample).map(([k, b]) => [k, b.toString("base64")]));
process.stdout.write(JSON.stringify([encode(frames), encode(reissuePractice())]));
"""
    raw = subprocess.check_output(["node", "--input-type=module"], cwd=ROOT, input=source)
    return [{name: base64.b64decode(value, validate=True) for name, value in sample.items()}
            for sample in json.loads(raw)]


class NativeDraft(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.f, cls.reissue = fixture()
        cls.reissue["credential"] = cls.reissue.pop("oldCredential")
        cls.reissue["replacement"] = cls.reissue.pop("newCredential")
        cls.f["nextEvidence"] = cls.f["evidence"]
        cls.lib = c.CDLL(str(LIB))
        for name, args in [
            ("present", [P, N] * len(PRESENT)),
            ("refresh", [P, N] * len(REFRESH)),
            ("reissue", [P, N] * len(REISSUE)),
            ("begin", [P, N] * len(BEGIN) + [c.POINTER(P)]),
            ("select", [P, N] * len(SELECT) + [c.POINTER(P)]),
            ("finish", [P] + [P, N] * len(FINISH)),
            ("cancel", [P]),
        ]:
            fn = getattr(cls.lib, "safevote_draft_" + name + "_v1")
            fn.argtypes, fn.restype = args + OUTPUTS, c.c_int
        for fn in [cls.lib.safevote_draft_free_v1, cls.lib.safevote_free_v1]:
            fn.argtypes, fn.restype = [P], None

    def arguments(self, names, source=None, **changes):
        source = self.f if source is None else source
        args = []
        for name in names:
            data = changes.get(name, source[name])
            args.extend((data, len(data)) if data is not None else (None, 1))
        return args

    def reply(self, fn, *args, status=0):
        data, size = P(1), N(1)
        rc = fn(*args, c.byref(data), c.byref(size))
        self.assertEqual(rc, status)
        if status:
            self.assertIsNone(data.value)
            self.assertEqual(size.value, 0)
            return None
        self.assertTrue(data.value and size.value)
        try:
            return c.string_at(data, size.value)
        finally:
            self.lib.safevote_free_v1(data)

    def begin(self, expected=None, status=0, *, interactive=False, **changes):
        token = P(1)
        fn = self.lib.safevote_draft_select_v1 if interactive else self.lib.safevote_draft_begin_v1
        args = self.arguments(SELECT if interactive else BEGIN, **changes)
        reply = self.reply(fn, *args, c.byref(token), status=status)
        if expected is not None or status:
            self.assertIsNone(token.value)
            self.assertTrue(reply == expected, "unexpected review refusal")
            return None
        self.assertTrue(token.value and token.value != 1)
        self.addCleanup(self.lib.safevote_draft_free_v1, token)
        self.assertTrue(reply == self.f["review"], "review mismatch")
        return token

    def finish(self, token, status=0, **changes):
        return self.reply(self.lib.safevote_draft_finish_v1, token,
                          *self.arguments(FINISH, **changes), status=status)

    def cancel(self, token, status=0):
        return self.reply(self.lib.safevote_draft_cancel_v1, token, status=status)

    def test_presentation(self):
        present = self.lib.safevote_draft_present_v1
        self.assertEqual(self.reply(present, *self.arguments(PRESENT)), self.f["presentation"])
        for field, bad, status, expected in [
            ("pin", bytes(31), ARGUMENT, None),
            ("pin", bytes(32), 0, b"refuse row.body-digest"),
            ("code", bytes(32), 0, b"refuse lock.code"),
            ("handle", bytes(32), 0, b"refuse ballot.handle"),
            ("credential", b"", 0, b"refuse row.body-digest"),
            ("credential", bytes(1048577), TOO_LARGE, None),
            ("evidence", None, ARGUMENT, None),
            ("evidence", b"", 0, b"refuse invalid-wire"),
            ("evidence", self.f["changedEvidence"], 0, b"refuse ballot.replacement"),
        ]:
            with self.subTest(field=field, expected=expected):
                args = self.arguments(PRESENT, **{field: bad})
                self.assertEqual(self.reply(present, *args, status=status), expected)

    def test_refresh(self):
        refresh = self.lib.safevote_draft_refresh_v1
        same = self.reply(refresh, *self.arguments(REFRESH))
        self.assertTrue(same == self.f["presentation"], "unchanged prefix changed presentation")
        for field, bad, status, expected in [
            ("pin", bytes(31), ARGUMENT, None),
            ("code", bytes(32), 0, b"refuse lock.code"),
            ("handle", bytes(32), 0, b"refuse ballot.handle"),
            ("credential", b"", 0, b"refuse row.body-digest"),
            ("credential", bytes(1048577), TOO_LARGE, None),
            ("nextEvidence", self.f["changedEvidence"], 0, b"refuse ballot.replacement"),
        ]:
            with self.subTest(field=field, status=status):
                args = self.arguments(REFRESH, **{field: bad})
                self.assertTrue(self.reply(refresh, *args, status=status) == expected)
        for field in ("evidence", "nextEvidence"):
            for bad, status in [(None, ARGUMENT), (bytes((16 << 20) + 1), TOO_LARGE), (b"", 0)]:
                with self.subTest(field=field, status=status):
                    args = self.arguments(REFRESH, **{field: bad})
                    expected = None if status else b"refuse invalid-wire"
                    self.assertTrue(self.reply(refresh, *args, status=status) == expected)
        # At both exact limits the ABI still hands the malformed packets to Lean.
        cap = bytes(16 << 20)
        args = self.arguments(REFRESH, evidence=cap, nextEvidence=cap)
        self.assertTrue(self.reply(refresh, *args) == b"refuse invalid-wire")
        self.assertEqual(refresh(*self.arguments(REFRESH), None, None), ARGUMENT)

    def test_refresh_amendment(self):
        # Both positions are independently signed. The account remains eligible
        # while the title and the option-to-column mapping change.
        account = dict(handle=self.f["quietHandle"], credential=self.f["quietCredential"])
        before, after = self.f["before"], self.f["after"]
        present = self.lib.safevote_draft_present_v1
        refresh = self.lib.safevote_draft_refresh_v1
        old = self.reply(present, *self.arguments(PRESENT, **account, evidence=before))
        new = self.reply(present, *self.arguments(PRESENT, **account, evidence=after))
        self.assertTrue(old.startswith(b"{") and new.startswith(b"{") and old != new)
        forward = self.arguments(REFRESH, **account, evidence=before, nextEvidence=after)
        self.assertTrue(self.reply(refresh, *forward) == new, "wrong amended presentation")
        rollback = self.arguments(REFRESH, **account, evidence=after, nextEvidence=before)
        self.assertTrue(self.reply(refresh, *rollback) == b"refuse log.consistency")

    def test_reissue(self):
        f = self.reissue
        reissue = self.lib.safevote_draft_reissue_v1
        before, after = f["evidence"], f["nextEvidence"]
        old, new = f["credential"], f["replacement"]
        next_args = self.arguments(PRESENT, f, evidence=after, credential=new)
        expected = self.reply(self.lib.safevote_draft_present_v1, *next_args)
        self.assertTrue(expected.startswith(b"{"))
        self.assertTrue(self.reply(reissue, *self.arguments(REISSUE, f)) == expected,
                        "wrong replacement presentation")
        # Ordinary refresh cannot silently switch credentials.
        same = self.reply(self.lib.safevote_draft_refresh_v1, *self.arguments(REFRESH, f))
        self.assertTrue(same == b"refuse row.body-digest")
        for changes, reason in [
            (dict(nextEvidence=before, replacement=old), b"ballot.credential"),
            (dict(evidence=after, nextEvidence=before, credential=new, replacement=old),
             b"log.consistency"),
            (dict(credential=new), b"row.body-digest"),
            (dict(replacement=old), b"row.body-digest"),
            (dict(replacement=self.f["credential"]), b"row.body-digest"),
            (dict(nextEvidence=b""), b"invalid-wire"),
        ]:
            with self.subTest(reason=reason):
                args = self.arguments(REISSUE, f, **changes)
                self.assertTrue(self.reply(reissue, *args) == b"refuse " + reason)

    def test_reissue_bounds(self):
        f = self.reissue
        reissue = self.lib.safevote_draft_reissue_v1
        for field, cap in [("credential", 1 << 20), ("replacement", 1 << 20),
                           ("evidence", 16 << 20), ("nextEvidence", 16 << 20)]:
            with self.subTest(field=field):
                self.reply(reissue, *self.arguments(REISSUE, f, **{field: None}), status=ARGUMENT)
                args = self.arguments(REISSUE, f, **{field: bytes(cap + 1)})
                self.reply(reissue, *args, status=TOO_LARGE)
        args = self.arguments(REISSUE, f, replacement=bytes(1 << 20))
        self.assertTrue(self.reply(reissue, *args) == b"refuse row.body-digest")
        # A null, zero-length replacement on an unchanged prefix must still
        # be checked as a reissue, even though ordinary refresh would succeed.
        prefix = self.arguments(REFRESH, f, nextEvidence=f["evidence"])
        self.assertTrue(self.reply(reissue, *prefix, None, 0) == b"refuse row.body-digest")
        self.assertEqual(reissue(*self.arguments(REISSUE, f), None, None), ARGUMENT)

    def test_selection(self):
        # Both private input formats must produce exactly the signed candidate.
        token = self.begin(interactive=True)
        self.assertTrue(self.finish(token) == self.f["submission"], "candidate mismatch")
        self.assertEqual(self.cancel(token), CONSUMED)
        pending = self.begin(interactive=True)
        self.assertEqual(self.cancel(pending), b"cancelled")
        self.assertEqual(self.finish(pending), CONSUMED)

    def test_selection_order(self):
        # The native ABI checks the seed before sizes. Only bounded fields
        # reach Lean. begin checks both the exact reply and a null draft.
        cap = 160 << 10
        self.begin(interactive=True, status=ARGUMENT, seed=b"", selection=bytes(cap + 1))
        self.begin(interactive=True, status=TOO_LARGE, selection=bytes(cap + 1))
        stale = self.f["staleSelection"]
        wrong = self.f["selection"].replace(b'"city"', b'"other"')
        over = wrong.replace(b'["yes"]', b'["yes","unknown"]')
        for changes, reason in [
            (dict(selection=bytes(cap), handle=bytes(32)), b"invalid-wire"),
            (dict(selection=stale + b"\x00", evidence=self.f["changedEvidence"]), b"invalid-wire"),
            (dict(selection=stale, evidence=self.f["changedEvidence"]), b"ballot.replacement"),
            (dict(selection=stale, handle=bytes(32)), b"ballot.handle"),
            (dict(selection=stale.replace(b'"city"', b'"other"')), b"ballot.state"),
            (dict(selection=over), b"ballot.style"),
            (dict(selection=over.replace(b'"other"', b'"city"')), b"ballot.overvote"),
        ]:
            with self.subTest(reason=reason):
                self.begin(b"refuse " + reason, interactive=True, **changes)

    def test_selection_refusals(self):
        for name in ("pin", "code", "handle", "seed"):
            self.begin(interactive=True, status=ARGUMENT, **{name: bytes(31)})
        for name, cap in [("credential", 1 << 20), ("selection", 160 << 10), ("evidence", 16 << 20)]:
            self.begin(interactive=True, status=TOO_LARGE, **{name: bytes(cap + 1)})
            self.begin(interactive=True, status=ARGUMENT, **{name: None})
        self.reply(self.lib.safevote_draft_select_v1, *self.arguments(SELECT), None, status=ARGUMENT)
        self.begin(b"refuse ballot.state", interactive=True, selection=self.f["staleSelection"])
        self.begin(b"refuse ballot.replacement", interactive=True, evidence=self.f["changedEvidence"])
        raw = self.f["selection"]
        for bad in (b"", bytes(160 << 10), self.f["choices"], raw + b" ", raw + b"\xff"):
            self.begin(b"refuse invalid-wire", interactive=True, selection=bad)
        self.begin(b"refuse ballot.overvote", interactive=True,
                   selection=raw.replace(b'["yes"]', b'["yes","no"]'))
        self.begin(b"refuse ballot.option", interactive=True,
                   selection=raw.replace(b'["yes"]', b'["unknown"]'))
        self.begin(b"refuse invalid-wire", choices=raw)

    def test_independent_buffers(self):
        # Destroy the borrowed inputs. The review bytes remain caller-owned
        # even after the completed token is released.
        inputs = {k: c.create_string_buffer(self.f[k], len(self.f[k])) for k in BEGIN}
        token, data, size = P(), P(), N()
        rc = self.lib.safevote_draft_begin_v1(
            *self.arguments(BEGIN, **inputs), c.byref(token), c.byref(data), c.byref(size))
        self.assertEqual(rc, 0)
        self.assertTrue(token.value and data.value)
        try:
            try:
                for buf in inputs.values():
                    c.memset(buf, 0, len(buf))
                self.assertEqual(self.finish(token), self.f["submission"])
                self.assertEqual(self.finish(token), CONSUMED)
                self.assertEqual(self.cancel(token), CONSUMED)
            finally:
                self.lib.safevote_draft_free_v1(token)
            self.assertEqual(c.string_at(data, size.value), self.f["review"])
        finally:
            self.lib.safevote_free_v1(data)

    def test_cancel_and_drop(self):
        self.lib.safevote_draft_free_v1(None)
        self.cancel(None, ARGUMENT)
        self.finish(None, ARGUMENT)
        first, second = self.begin(), self.begin()
        self.assertEqual(self.cancel(first), b"cancelled")
        self.assertEqual(self.cancel(first), CONSUMED)
        self.assertEqual(self.finish(first), CONSUMED)
        self.assertEqual(self.finish(second), self.f["submission"])
        self.begin()  # Cleanup must also release a pending token.

    def test_begin_refusals(self):
        for name in ("pin", "code", "handle", "seed"):
            self.begin(status=ARGUMENT, **{name: bytes(31)})
        for name, cap in [("credential", 1 << 20), ("choices", 160 << 10), ("evidence", 16 << 20)]:
            self.begin(status=TOO_LARGE, **{name: bytes(cap + 1)})
            self.begin(status=ARGUMENT, **{name: None})
        self.begin(b"refuse invalid-wire", choices=self.f["choices"] + b"\0")
        self.begin(b"refuse row.body-digest", credential=b"")
        self.begin(b"refuse ballot.handle", handle=bytes(32))
        self.begin(b"refuse ballot.replacement", evidence=self.f["changedEvidence"])
        self.reply(self.lib.safevote_draft_begin_v1, *self.arguments(BEGIN), None, status=ARGUMENT)

    def test_failed_finish_consumes(self):
        for field, bad, status, expected in [
            ("pin", bytes(31), ARGUMENT, None),
            ("pin", bytes(32), 0, b"refuse row.body-digest"),
            ("code", bytes(32), 0, b"refuse lock.code"),
            ("signature", bytes(4213), 0, b"refuse ballot.signature"),
            ("signature", bytes(4214), TOO_LARGE, None),
            ("evidence", None, ARGUMENT, None),
            ("evidence", b"", 0, b"refuse invalid-wire"),
            ("evidence", self.f["changedEvidence"], 0, b"refuse session.changed"),
            ("signature", bytes(3405), 0, b"refuse ballot.signature"),
        ]:
            with self.subTest(field=field, expected=expected, status=status):
                token = self.begin()
                self.assertEqual(self.finish(token, status, **{field: bad}), expected)
                self.assertEqual(self.finish(token), CONSUMED)
        token = self.begin()
        rc = self.lib.safevote_draft_finish_v1(token, *self.arguments(FINISH), None, None)
        self.assertEqual(rc, ARGUMENT)
        self.assertEqual(self.finish(token), CONSUMED)

        cancelled = self.begin()
        self.assertEqual(self.lib.safevote_draft_cancel_v1(cancelled, None, None), ARGUMENT)
        self.assertEqual(self.finish(cancelled), CONSUMED)

    def test_concurrent_use(self):
        # CDLL releases the GIL. Join both calls before freeing the handle.
        with ThreadPoolExecutor(max_workers=2) as pool:
            for other in [self.finish, self.cancel]:
                token = self.begin()
                gate = threading.Barrier(2, timeout=30)

                def call(fn):
                    gate.wait()
                    return fn(token)

                a, b = pool.submit(call, self.finish), pool.submit(call, other)
                outcomes = [a.result(), b.result()]
                self.assertEqual(outcomes.count(CONSUMED), 1)
                outcomes.remove(CONSUMED)
                valid = [self.f["submission"]]
                if other == self.cancel:
                    valid.append(b"cancelled")
                self.assertIn(outcomes[0], valid)
                self.assertEqual(self.cancel(token), CONSUMED)


if __name__ == "__main__":
    unittest.main()
