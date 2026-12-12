"""Local Format 2 evidence checks through the SafeVote v1 host ABI."""
import ctypes as c


class SafeVote:
    def __init__(self, library):
        self._lib = c.CDLL(str(library))
        signature = [
            c.c_char_p, c.c_size_t, c.POINTER(c.c_void_p), c.POINTER(c.c_size_t)
        ]
        self._lib.safevote_decode_log_entry_v1.argtypes = signature
        self._lib.safevote_decode_log_entry_v1.restype = c.c_int
        pins = [c.c_uint32, c.c_char_p, c.c_size_t, c.c_char_p, c.c_size_t]
        for operation in (
            self._lib.safevote_verify_recorded_v1, self._lib.safevote_verify_tally_v1,
            self._lib.safevote_verify_open_tally_v1,
            self._lib.safevote_verify_definition_v1, self._lib.safevote_verify_amended_ballot_v1,
            self._lib.safevote_verify_opening_v1, self._lib.safevote_verify_admissions_v1,
            self._lib.safevote_verify_amended_canvass_v1, self._lib.safevote_verify_amended_tally_v1,
            self._lib.safevote_verify_disposition_v1, self._lib.safevote_check_pending_v1,
            self._lib.safevote_check_pending_pair_v1, self._lib.safevote_verify_observer_history_v1,
            self._lib.safevote_assess_observer_history_v1, self._lib.safevote_verify_amended_receipt_v1,
            self._lib.safevote_verify_receipt_lookup_v1, self._lib.safevote_verify_open_receipt_v1,
        ):
            operation.argtypes = [*pins, *signature]
            operation.restype = c.c_int
        for operation in (self._lib.safevote_verify_extension_v1, self._lib.safevote_verify_agreement_v1,
                          self._lib.safevote_verify_amended_agreement_v1,
                          self._lib.safevote_verify_agreement_report_v1,
                          self._lib.safevote_verify_amended_agreement_report_v1):
            operation.argtypes = [*pins, c.c_char_p, c.c_size_t, *signature]
            operation.restype = c.c_int
        self._lib.safevote_verify_review_v1.argtypes = [
            *pins, c.c_char_p, c.c_size_t, c.c_char_p, c.c_size_t, *signature
        ]
        self._lib.safevote_verify_review_v1.restype = c.c_int
        self._lib.safevote_free_v1.argtypes = [c.c_void_p]
        self._lib.safevote_free_v1.restype = None

    def decode_log_entry(self, entry: bytes) -> bytes:
        """Decode one compact public entry. Returns structural JSON or a Lean refusal."""
        if type(entry) is not bytes:
            raise TypeError("entry must be bytes")
        if len(entry) > 65535:
            raise ValueError("entry exceeds 65535 bytes")
        return self._call(self._lib.safevote_decode_log_entry_v1, entry, len(entry))

    def verify_recorded(self, mode: str, definition_pin: bytes, election_code: bytes,
                        evidence: bytes) -> bytes:
        """Check public evidence with independently authenticated mode and pins.

        Return the CLI response without its newline. Only 'recorded' denotes
        success. A 'refuse' response carries the verifier's refusal code.
        """
        return self._verify(self._lib.safevote_verify_recorded_v1, mode,
                            definition_pin, election_code, evidence)

    def verify_tally(self, mode: str, definition_pin: bytes, election_code: bytes,
                     evidence: bytes) -> bytes:
        """Verify a public SVT1 packet with independently authenticated mode and pins.

        Return the exact UTF-8 JSON report or 'refuse <code>' without a newline.
        """
        return self._verify(self._lib.safevote_verify_tally_v1, mode,
                            definition_pin, election_code, evidence)

    def verify_open_tally(self, mode: str, definition_pin: bytes, election_code: bytes,
                          evidence: bytes) -> bytes:
        """Verify a public SVU1 packet under independent pins in test mode.

        Return the exact JSON report or 'refuse <code>' without a newline.
        The native verifier checks the 82 MiB limit before copying evidence.
        """
        return self._verify(self._lib.safevote_verify_open_tally_v1, mode,
                            definition_pin, election_code, evidence)

    def verify_disposition(self, mode: str, definition_pin: bytes, election_code: bytes,
                           evidence: bytes) -> bytes:
        """Replay a test SVT1 packet and report each ballot in log order.

        Return the exact JSON report or 'refuse <code>'. Live mode is refused.
        """
        return self._verify(self._lib.safevote_verify_disposition_v1, mode,
                            definition_pin, election_code, evidence)

    def verify_receipt_lookup(self, mode: str, definition_pin: bytes, election_code: bytes,
                              evidence: bytes) -> bytes:
        """Check a receipt locally in a closed SVT1 test election.

        Prefix the record with the saved 32-byte tracker and big-endian uint32 revision.
        """
        return self._verify(self._lib.safevote_verify_receipt_lookup_v1, mode,
                            definition_pin, election_code, evidence)

    def verify_open_receipt(self, mode: str, definition_pin: bytes, election_code: bytes,
                            evidence: bytes) -> bytes:
        """Check the private tracker and revision against a complete SVU1 test tally."""
        return self._verify(self._lib.safevote_verify_open_receipt_v1, mode,
                            definition_pin, election_code, evidence)

    def verify_amended_receipt(self, mode: str, definition_pin: bytes, election_code: bytes,
                               evidence: bytes) -> bytes:
        """Replay SVX1 for the supplied tracker and revision under the independent pins."""
        return self._verify(self._lib.safevote_verify_amended_receipt_v1, mode,
                            definition_pin, election_code, evidence)

    def verify_definition(self, mode: str, definition_pin: bytes, election_code: bytes,
                          evidence: bytes) -> bytes:
        """Verify the witnessed pre-close definition history with independent pins."""
        return self._verify(self._lib.safevote_verify_definition_v1, mode,
                            definition_pin, election_code, evidence)

    def verify_opening(self, mode: str, definition_pin: bytes, election_code: bytes,
                       evidence: bytes) -> bytes:
        """Verify SVO1 opening evidence. Return exact JSON or 'refuse <code>'.

        A valid report can describe an incomplete opening. Inspect 'quorum'.
        """
        return self._verify(self._lib.safevote_verify_opening_v1, mode,
                            definition_pin, election_code, evidence)

    def verify_admissions(self, mode: str, definition_pin: bytes, election_code: bytes,
                          evidence: bytes) -> bytes:
        """Verify every pre-close admission. Retained parts do not establish counting."""
        return self._verify(self._lib.safevote_verify_admissions_v1, mode,
                            definition_pin, election_code, evidence)

    def check_pending(self, mode: str, definition_pin: bytes, election_code: bytes,
                      evidence: bytes) -> bytes:
        """Check a saved submission locally against a witnessed test history.

        Keep the packet private. Return exact JSON with status pending, exact
        or occupied, or 'refuse <code>'. The status concerns the saved slot
        in this history and says nothing about freshness or counting.
        """
        return self._verify(self._lib.safevote_check_pending_v1, mode,
                            definition_pin, election_code, evidence)

    def check_pending_pair(self, mode: str, definition_pin: bytes, election_code: bytes,
                           evidence: bytes) -> bytes:
        """Compare one private saved submission with two witnessed histories locally.

        Use the check_pending header and framed ballot, then a u32 big-endian
        length and first SVA1 followed by the second SVA1. Test elections only.
        The JSON findings and relation do not establish freshness or counting.
        """
        return self._verify(self._lib.safevote_check_pending_pair_v1, mode,
                            definition_pin, election_code, evidence)

    def verify_observer_history(self, mode: str, definition_pin: bytes, election_code: bytes,
                                evidence: bytes) -> bytes:
        """Authenticate an observer's signed history for a test election.

        Prefix the exact SVJ1 file with the 32 raw bytes of the independently
        trusted observer code. The JSON reply does not establish freshness or
        independence. Live mode returns 'refuse invalid-arguments'.
        """
        return self._verify(self._lib.safevote_verify_observer_history_v1, mode,
                            definition_pin, election_code, evidence)

    def assess_observer_history(self, mode: str, definition_pin: bytes, election_code: bytes,
                                evidence: bytes) -> bytes:
        """Authenticate an observer history and check the supplied time window.

        Prefix the verify_observer_history packet with now, maximum age and
        future skew in seconds as three unsigned big-endian 64-bit integers.
        Returns a recent or outside-window JSON check, or a refusal.
        """
        return self._verify(self._lib.safevote_assess_observer_history_v1, mode,
                            definition_pin, election_code, evidence)

    def verify_amended_canvass(self, mode: str, definition_pin: bytes, election_code: bytes,
                               evidence: bytes) -> bytes:
        """Verify both closes and the selected ballots. This does not verify tally totals."""
        return self._verify(self._lib.safevote_verify_amended_canvass_v1, mode,
                            definition_pin, election_code, evidence)

    def verify_amended_tally(self, mode: str, definition_pin: bytes, election_code: bytes,
                             evidence: bytes) -> bytes:
        """Verify the witnessed tally after election rule changes, including both closes."""
        return self._verify(self._lib.safevote_verify_amended_tally_v1, mode,
                            definition_pin, election_code, evidence)

    def verify_amended_ballot(self, mode: str, definition_pin: bytes, election_code: bytes,
                              evidence: bytes) -> bytes:
        """Verify a signed ballot in its amended state. This does not establish counting."""
        return self._verify(self._lib.safevote_verify_amended_ballot_v1, mode,
                            definition_pin, election_code, evidence)

    def verify_agreement(self, mode: str, definition_pin: bytes, election_code: bytes,
                         left: bytes, right: bytes) -> bytes:
        """Replay two SVT1 packets. Return 'agreed <rootHex> <size>' or 'refuse <code>'.

        Agreement establishes neither freshness nor independent sources.
        """
        return self._verify(self._lib.safevote_verify_agreement_v1, mode,
                            definition_pin, election_code, left, right)

    def verify_amended_agreement(self, mode: str, definition_pin: bytes, election_code: bytes,
                         left: bytes, right: bytes) -> bytes:
        """Replay two SVX1 packets. Return 'agreed <rootHex> <size>' or 'refuse <code>'.

        Agreement establishes neither freshness nor independent sources.
        """
        return self._verify(self._lib.safevote_verify_amended_agreement_v1, mode,
                            definition_pin, election_code, left, right)

    def verify_agreement_report(self, mode: str, definition_pin: bytes, election_code: bytes,
                         left: bytes, right: bytes) -> bytes:
        """Replay two SVT1 packets. Return signed times as JSON or 'refuse <code>'.

        Agreement establishes neither freshness nor independent sources.
        """
        return self._verify(self._lib.safevote_verify_agreement_report_v1, mode,
                            definition_pin, election_code, left, right)

    def verify_amended_agreement_report(self, mode: str, definition_pin: bytes, election_code: bytes,
                         left: bytes, right: bytes) -> bytes:
        """Replay two SVX1 packets. Return signed times as JSON or 'refuse <code>'.

        Agreement establishes neither freshness nor independent sources.
        """
        return self._verify(self._lib.safevote_verify_amended_agreement_report_v1, mode,
                            definition_pin, election_code, left, right)

    def verify_review(self, mode: str, definition_pin: bytes, election_code: bytes,
                      policy: bytes, left: bytes, right: bytes) -> bytes:
        """Apply an external SVR1 policy. Inspect 'satisfied' even on a JSON reply."""
        return self._verify(self._lib.safevote_verify_review_v1, mode,
                            definition_pin, election_code, policy, left, right)

    def verify_extension(self, mode: str, definition_pin: bytes, election_code: bytes,
                         earlier: bytes, later: bytes) -> bytes:
        """Replay both recordings. Equal logs are consistent. No freshness claim."""
        return self._verify(self._lib.safevote_verify_extension_v1, mode,
                            definition_pin, election_code, earlier, later)

    def _verify(self, operation, mode, *fields) -> bytes:
        if mode not in ("test", "live"):
            raise ValueError("mode must be test or live")
        if not all(type(value) is bytes for value in fields):
            raise TypeError("pins and evidence must be bytes")
        args = [arg for field in fields for arg in (field, len(field))]
        return self._call(operation, int(mode == "live"), *args)

    def verify_my_recording(self, mode: str, definition_pin: bytes, election_code: bytes,
                            evidence: bytes, saved_tracker: bytes) -> bytes:
        """Match the verified recording to a tracker saved separately by the voter."""
        if type(saved_tracker) is not bytes:
            raise TypeError("saved tracker must be bytes")
        if len(saved_tracker) != 32:
            raise ValueError("expected a 32-byte saved tracker")
        reply = self.verify_recorded(mode, definition_pin, election_code, evidence)
        if reply.startswith(b"recorded ") and not reply.startswith(
                b"recorded " + saved_tracker.hex().encode("ascii") + b" "):
            return b"refuse host.tracker-mismatch"
        return reply

    def _call(self, operation, *args) -> bytes:
        output = c.c_void_p()
        size = c.c_size_t()
        # ctypes can raise (for example, on Ctrl-C) after the native call
        # fills the initially null output slot but before returning its status.
        status = None
        try:
            status = operation(*args, c.byref(output), c.byref(size))
            if status:
                raise ValueError(f"SafeVote ABI status {status}")
            return c.string_at(output, size.value)
        finally:
            if not status and output.value:
                self._lib.safevote_free_v1(output)
