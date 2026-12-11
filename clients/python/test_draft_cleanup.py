"""Check native reply lifetimes without reading a released pointer."""
import ctypes as c
import gc
from types import SimpleNamespace
from unittest import TestCase, main
from unittest.mock import patch

from safevote import SafeVote
from safevote_draft import SyntheticDrafts


class DraftCleanup(TestCase):
    def setUp(self):
        self.reply = c.create_string_buffer(b"SVP1" + bytes(range(32)) + b"input")
        self.freed = []
        self.api = SyntheticDrafts.__new__(SyntheticDrafts)
        self.api._client = SafeVote.__new__(SafeVote)
        self.api._client._lib = SimpleNamespace(
            safevote_free_v1=lambda p: self.freed.append(p.value),
            safevote_draft_free_v1=lambda p: self.freed.append(p.value) if p.value else None,
            safevote_draft_finish_v1=lambda *args: 2,
            safevote_draft_cancel_v1=lambda *args: 2,
        )

    def start(self, handle=1, interrupt=False):
        def operation(token, reply, size):
            c.cast(token, c.POINTER(c.c_void_p))[0] = handle
            c.cast(reply, c.POINTER(c.c_void_p))[0] = c.addressof(self.reply)
            c.cast(size, c.POINTER(c.c_size_t))[0] = c.sizeof(self.reply) - 1
            if interrupt:
                raise KeyboardInterrupt
            return 0
        return self.api._start(operation)

    def test_review_lifetime(self):
        draft = self.start()
        read = c.string_at

        def under_lock(*args):
            self.assertTrue(draft._lock.locked())
            self.assertFalse(self.freed)
            return read(*args)

        with patch.object(c, "string_at", under_lock):
            tracker, signing = draft.tracker, draft.signing_input
        draft.close()
        draft.close()
        self.assertEqual(tracker, bytes(range(32)))
        self.assertEqual(signing, b"input")
        self.assertEqual(self.freed, [c.addressof(self.reply), 1])
        for field in ("tracker", "signing_input"):
            with self.assertRaisesRegex(ValueError, "closed"):
                getattr(draft, field)

    def test_consume_error_and_abandonment(self):
        for method, args in [("finish", (b"",) * 4), ("cancel", ())]:
            draft = self.start()
            with self.assertRaisesRegex(ValueError, "ABI status 2"):
                getattr(draft, method)(*args)
            with self.assertRaisesRegex(ValueError, "closed"):
                _ = draft.signing_input
            draft.close()
        self.start()
        gc.collect()
        self.assertEqual(self.freed, [c.addressof(self.reply), 1] * 3)

    def test_interrupted_or_malformed(self):
        with self.assertRaises(KeyboardInterrupt):
            self.start(interrupt=True)
        self.reply[0] = b"?"
        with self.assertRaisesRegex(RuntimeError, "malformed"):
            self.start()
        self.assertEqual(self.freed, [c.addressof(self.reply), 1] * 2)

    def test_interrupt_after_finish_reply(self):
        output = c.create_string_buffer(b"candidate")

        def interrupt(*args):
            c.cast(args[-2], c.POINTER(c.c_void_p))[0] = c.addressof(output)
            raise KeyboardInterrupt

        self.api._client._lib.safevote_draft_finish_v1 = interrupt
        draft = self.start()
        with self.assertRaises(KeyboardInterrupt):
            draft.finish(b"", b"", b"", b"")
        self.assertEqual(self.freed, [c.addressof(output), c.addressof(self.reply), 1])

    def test_refusal(self):
        self.reply = c.create_string_buffer(b"refuse ballot.state")
        self.assertEqual(self.start(handle=None), b"refuse ballot.state")
        self.assertEqual(self.freed, [c.addressof(self.reply)])


if __name__ == "__main__":
    main()
