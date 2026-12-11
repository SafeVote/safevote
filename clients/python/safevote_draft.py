"""Opt-in, in-memory Format 2 drafts for synthetic elections only.

Never log or transmit the private choices and seed. The caller supplies
fresh randomness. There is no constant-time or memory erasure guarantee.
"""
import ctypes as c
import threading
from typing import Union
import weakref

from safevote import SafeVote


def _fields(*values):
    if not all(type(value) is bytes for value in values):
        raise TypeError("draft fields must be bytes")
    return [arg for value in values for arg in (value, len(value))]


def _discard(lib, handle, review):
    try:
        if review.value:
            lib.safevote_free_v1(review)
    finally:
        lib.safevote_draft_free_v1(handle)


class Draft:
    """A single review. Use as a context manager or close when abandoned.

    Read tracker and signing_input before finish, cancel or close. Once the
    review is consumed, either property raises ValueError. The caller owns
    the immutable bytes already returned and all inputs to this binding.
    """

    def __init__(self, client):
        self._client = client
        # Keep the native reply itself until consumption. Only copy the
        # specific bytes requested by the caller while holding the lock.
        self._review = c.c_void_p()
        self._size = c.c_size_t()
        self._handle = c.c_void_p()
        self._lock = threading.Lock()
        self._release = weakref.finalize(self, _discard, client._lib, self._handle, self._review)
        # Never release a token out from under a running daemon thread at exit.
        self._release.atexit = False

    def __copy__(self):
        raise TypeError("a draft cannot be copied")

    def __reduce__(self):
        raise TypeError("a draft cannot be serialized")

    def _read(self, offset, size):
        with self._lock:
            if not self._release.alive or not self._review.value:
                raise ValueError("draft review is closed")
            return c.string_at(self._review.value + offset, size)

    @property
    def tracker(self) -> bytes:
        return self._read(4, 32)

    @property
    def signing_input(self) -> bytes:
        """The exact bytes to authorize after reviewing this test ballot."""
        return self._read(36, self._size.value - 36)

    def _consume(self, operation, *fields) -> bytes:
        # ctypes releases the GIL. Keep exclusive ownership through native
        # return and disposal, even if local type validation fails first.
        with self._lock:
            if not self._release.alive:
                return b"refuse session.consumed"
            try:
                return self._client._call(operation, self._handle, *_fields(*fields))
            finally:
                self._release()

    def finish(self, definition_pin: bytes, election_code: bytes,
               evidence: bytes, signature: bytes) -> bytes:
        """Recheck the current SVA1 packet. Return SVB1 bytes or a refusal.

        A candidate is not a receipt. Any attempted finish spends this review.
        """
        return self._consume(self._client._lib.safevote_draft_finish_v1,
                             definition_pin, election_code, evidence, signature)

    def cancel(self) -> bytes:
        return self._consume(self._client._lib.safevote_draft_cancel_v1)

    def close(self) -> None:
        """Discard without completing. Repeated close is harmless."""
        with self._lock:
            self._release()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()


class SyntheticDrafts:
    """Local-only draft API. The native verifier only accepts test elections."""

    def __init__(self, library):
        self._client = SafeVote(library)
        lib = self._client._lib
        field = [c.c_char_p, c.c_size_t]
        outputs = [c.POINTER(c.c_void_p), c.POINTER(c.c_size_t)]
        lib.safevote_draft_present_v1.argtypes = field * 5 + outputs
        lib.safevote_draft_refresh_v1.argtypes = field * 6 + outputs
        lib.safevote_draft_reissue_v1.argtypes = field * 7 + outputs
        lib.safevote_draft_begin_v1.argtypes = field * 7 + [c.POINTER(c.c_void_p)] + outputs
        lib.safevote_draft_select_v1.argtypes = lib.safevote_draft_begin_v1.argtypes
        lib.safevote_draft_finish_v1.argtypes = [c.c_void_p] + field * 4 + outputs
        lib.safevote_draft_cancel_v1.argtypes = [c.c_void_p] + outputs
        for fn in (lib.safevote_draft_present_v1, lib.safevote_draft_refresh_v1,
                   lib.safevote_draft_reissue_v1, lib.safevote_draft_begin_v1,
                   lib.safevote_draft_select_v1,
                   lib.safevote_draft_finish_v1, lib.safevote_draft_cancel_v1):
            fn.restype = c.c_int
        lib.safevote_draft_free_v1.argtypes = [c.c_void_p]
        lib.safevote_draft_free_v1.restype = None

    def present(self, definition_pin: bytes, election_code: bytes, handle: bytes,
                credential: bytes, evidence: bytes) -> bytes:
        """Return verified ballot JSON or raw refusal bytes without opening a session."""
        args = _fields(definition_pin, election_code, handle, credential, evidence)
        return self._client._call(self._client._lib.safevote_draft_present_v1, *args)

    def refresh(self, definition_pin: bytes, election_code: bytes, handle: bytes,
                credential: bytes, evidence: bytes, next_evidence: bytes) -> bytes:
        """Check both histories and return the later ballot JSON or raw refusal bytes.

        Discard earlier choices if the presentation changes. An extension alone
        does not establish that this is the latest available record.
        """
        args = _fields(definition_pin, election_code, handle, credential, evidence, next_evidence)
        return self._client._call(self._client._lib.safevote_draft_refresh_v1, *args)

    def check_reissue(self, definition_pin: bytes, election_code: bytes, handle: bytes,
                      credential: bytes, evidence: bytes, next_evidence: bytes,
                      replacement: bytes) -> bytes:
        """Verify a changed credential in a strictly longer witnessed history.

        Return the replacement ballot JSON or raw refusal bytes. Discard the
        previous review and ask for fresh choices before preparing a new one.
        """
        args = _fields(definition_pin, election_code, handle, credential, evidence,
                       next_evidence, replacement)
        return self._client._call(self._client._lib.safevote_draft_reissue_v1, *args)

    def begin(self, definition_pin: bytes, election_code: bytes, handle: bytes,
              credential: bytes, seed: bytes, choices: bytes, evidence: bytes) -> Union[Draft, bytes]:
        """Return a Draft or raw 'refuse <code>' bytes. ABI errors raise ValueError."""
        return self._start(self._client._lib.safevote_draft_begin_v1, definition_pin, election_code,
                           handle, credential, seed, choices, evidence)

    def select(self, definition_pin: bytes, election_code: bytes, handle: bytes,
               credential: bytes, seed: bytes, selection: bytes, evidence: bytes) -> Union[Draft, bytes]:
        """Open a review with compact UTF-8 sv2/select/1 bytes in display order.

        Lean compares the envelope digest with the authenticated presentation.
        Return a single-use Draft or raw refusal bytes, as for begin.
        """
        return self._start(self._client._lib.safevote_draft_select_v1, definition_pin, election_code,
                           handle, credential, seed, selection, evidence)

    def _start(self, operation, *fields) -> Union[Draft, bytes]:
        args = _fields(*fields)
        draft = Draft(self._client)
        try:
            status = operation(*args, c.byref(draft._handle), c.byref(draft._review),
                               c.byref(draft._size))
            if status:
                raise ValueError(f"SafeVote ABI status {status}")
            size = draft._size.value
            if (not draft._handle.value and draft._review.value and size >= 7
                    and c.string_at(draft._review, 7) == b"refuse "):
                reply = c.string_at(draft._review, size)
                draft.close()
                return reply
            if (not draft._handle.value or not draft._review.value or size <= 36
                    or c.string_at(draft._review, 4) != b"SVP1"):
                raise RuntimeError("malformed draft review response")
            return draft
        except BaseException:
            draft.close()
            raise
