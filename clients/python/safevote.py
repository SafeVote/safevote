"""ctypes client for the SafeVote v1 host library."""
import ctypes as c
import json


class SafeVote:
    def __init__(self, library):
        self._lib = c.CDLL(str(library))
        self._lib.safevote_eval_v1.argtypes = [
            c.c_char_p, c.c_size_t, c.POINTER(c.c_void_p), c.POINTER(c.c_size_t)
        ]
        self._lib.safevote_eval_v1.restype = c.c_int
        self._lib.safevote_free_v1.argtypes = [c.c_void_p]
        self._lib.safevote_free_v1.restype = None

    def evaluate_bytes(self, request: bytes) -> bytes:
        output = c.c_void_p()
        size = c.c_size_t()
        status = self._lib.safevote_eval_v1(
            request, len(request), c.byref(output), c.byref(size)
        )
        if status:
            raise ValueError(f"SafeVote ABI status {status}")
        try:
            return c.string_at(output, size.value)
        finally:
            self._lib.safevote_free_v1(output)

    def evaluate(self, request):
        return json.loads(self.evaluate_bytes(json.dumps(request).encode("utf-8")))
