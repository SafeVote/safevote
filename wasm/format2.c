#include <lean/lean.h>
#include <string.h>

extern lean_object *initialize_BrowserFormat2(uint8_t builtin);
extern lean_object *sv_format2_cbor(uint32_t, uint32_t, uint32_t, lean_object *);
extern lean_object *sv_format2_checkpoint(uint32_t, uint32_t, lean_object *);
extern lean_object *sv_format2_receipt(uint32_t, uint32_t, uint64_t, uint32_t, uint32_t, lean_object *);
extern uint8_t sv_format2_proof(uint32_t, uint64_t, uint64_t, lean_object *);
extern void vir_set_io_initializing(uint8_t);

static int initialized;
static lean_object *answer;

int start(void) {
    if (!initialized) {
        lean_object *result = initialize_BrowserFormat2(1);
        initialized = lean_io_result_is_ok(result) ? 1 : -1;
        lean_dec(result);
        vir_set_io_initializing(0);
    }
    return initialized == 1;
}

static lean_object *copy(const uint8_t *raw, size_t length) {
    if (initialized != 1 || (!raw && length)) __builtin_trap();
    lean_object *input = lean_alloc_sarray(1, length, length);
    if (length) memcpy(lean_sarray_cptr(input), raw, length);
    return input;
}

extern lean_object *safevote_lean_decode_log_entry_v1(lean_object *);
const char *decode_log_entry(const uint8_t *raw, size_t length) {
    if (length > 65535) return NULL;
    if (answer) lean_dec(answer);
    answer = safevote_lean_decode_log_entry_v1(copy(raw, length));
    return lean_string_cstr(answer);
}

/* Local resource bounds, not part of the protocol. The caller borrows
   the returned string until the next check. */
const char *check_cbor(uint32_t op, uint32_t depth, uint32_t limit,
                       const uint8_t *raw, size_t length) {
    if (depth > 64 || limit > 1048576 || length > 1048576) return NULL;
    if (answer) lean_dec(answer);
    answer = sv_format2_cbor(op, depth, limit, copy(raw, length));
    return lean_string_cstr(answer);
}

uint32_t verify_proof(uint32_t op, uint64_t a, uint64_t b,
                      const uint8_t *raw, size_t length) {
    if (length > 66 * 32) return 0;
    return sv_format2_proof(op, a, b, copy(raw, length));
}

#define MAX_CHECKPOINT_BYTES (257 * (4 + 255 + 4096) + 1048576)

/* Up to 257 framed key/name pairs and a 1 MiB note. Lean checks each
   field bound and the caller-supplied policy before verifying signatures. */
const char *verify_checkpoint(uint32_t count, uint32_t threshold,
                              const uint8_t *raw, size_t length) {
    if (count > 256 || threshold > 256 || length > MAX_CHECKPOINT_BYTES)
        return NULL;
    if (answer) lean_dec(answer);
    answer = sv_format2_checkpoint(count, threshold, copy(raw, length));
    return lean_string_cstr(answer);
}

const char *verify_receipt(uint32_t count, uint32_t threshold, uint64_t index,
                           uint32_t entry_len, uint32_t steps,
                           const uint8_t *raw, size_t length) {
    if (count > 256 || threshold > 256 || entry_len > 1048576 || steps > 64 ||
        length < entry_len + steps * 32 ||
        length - entry_len - steps * 32 > MAX_CHECKPOINT_BYTES)
        return NULL;
    if (answer) lean_dec(answer);
    answer = sv_format2_receipt(count, threshold, index, entry_len, steps, copy(raw, length));
    return lean_string_cstr(answer);
}

extern lean_object *sv_format2_recorded(uint32_t, lean_object *);

/* Two independent 32-byte pins and at most 4 MiB of public evidence. */
const char *verify_recorded(uint32_t mode, const uint8_t *raw, size_t length) {
    if (mode > 1 || length > 64 + 4 * 1024 * 1024) return NULL;
    if (answer) lean_dec(answer);
    answer = sv_format2_recorded(mode, copy(raw, length));
    return lean_string_cstr(answer);
}

extern lean_object *sv_format2_extension(uint32_t, lean_object *);

/* Two 32-byte pins, the first length, then two bounded public evidence blobs.
   Lean checks the individual lengths and consumes the entire frame. */
const char *verify_extension(uint32_t mode, const uint8_t *raw, size_t length) {
    if (mode > 1 || length > 68 + 2 * 4 * 1024 * 1024) return NULL;
    if (answer) lean_dec(answer);
    answer = sv_format2_extension(mode, copy(raw, length));
    return lean_string_cstr(answer);
}

extern lean_object *safevote_lean_observer_history_v1(uint32_t, lean_object *);

/* Two pins, observer code and SVJ1 framing. Lean checks both nested lengths. */
const char *verify_observer_history(uint32_t mode, const uint8_t *raw, size_t length) {
    if (mode > 1 || length > 64 + 32 + 8 + 8192 + 16 * 1024 * 1024) return NULL;
    if (answer) lean_dec(answer);
    answer = safevote_lean_observer_history_v1(mode, copy(raw, length));
    return lean_string_cstr(answer);
}

extern lean_object *safevote_lean_observer_approval_v1(uint32_t, lean_object *);

/* Test election pins, independent file fingerprint and office handout. */
const char *verify_observer_approval(uint32_t mode, const uint8_t *raw, size_t length) {
    if (mode > 1 || length > 64 + 32 + 8192) return NULL;
    if (answer) lean_dec(answer);
    answer = safevote_lean_observer_approval_v1(mode, copy(raw, length));
    return lean_string_cstr(answer);
}

extern lean_object *safevote_lean_observer_recency_v1(uint32_t, lean_object *);

/* Recency adds three nonnegative 64-bit seconds before the observer code. */
const char *assess_observer_history(uint32_t mode, const uint8_t *raw, size_t length) {
    if (mode > 1 || length > 64 + 24 + 32 + 8 + 8192 + 16 * 1024 * 1024) return NULL;
    if (answer) lean_dec(answer);
    answer = safevote_lean_observer_recency_v1(mode, copy(raw, length));
    return lean_string_cstr(answer);
}

extern lean_object *sv_format2_tally(uint32_t, lean_object *);
extern lean_object *safevote_lean_open_tally_v1(uint32_t, lean_object *);
extern lean_object *safevote_lean_disposition_v1(uint32_t, lean_object *);

extern lean_object *safevote_lean_definition_v1(uint32_t, lean_object *);
extern lean_object *safevote_lean_open_receipt_v1(uint32_t, lean_object *);
extern lean_object *safevote_lean_receipt_lookup_v1(uint32_t, lean_object *);
extern lean_object *safevote_lean_observer_continuity_v1(uint32_t, lean_object *);
extern lean_object *safevote_lean_amended_receipt_v1(uint32_t, lean_object *);
extern lean_object *safevote_lean_amended_tally_v1(uint32_t, lean_object *);
extern lean_object *safevote_lean_amended_canvass_v1(uint32_t, lean_object *);
extern lean_object *safevote_lean_opening_v1(uint32_t, lean_object *);
extern lean_object *safevote_lean_admissions_v1(uint32_t, lean_object *);
extern lean_object *safevote_lean_amended_ballot_v1(uint32_t, lean_object *);

/* Two 32-byte pins followed by one bounded public packet. Lean validates
   its complete framing, including the nested SVD1 in an amended ballot. */
static const char *verify_bounded_packet(uint32_t mode, const uint8_t *raw, size_t length, size_t limit,
                                 lean_object *(*check)(uint32_t, lean_object *)) {
    if (mode > 1 || length > 64 + limit) return NULL;
    if (answer) lean_dec(answer);
    answer = check(mode, copy(raw, length));
    return lean_string_cstr(answer);
}

static const char *verify_packet(uint32_t mode, const uint8_t *raw, size_t length,
                                 lean_object *(*check)(uint32_t, lean_object *)) {
    return verify_bounded_packet(mode, raw, length, 16 * 1024 * 1024, check);
}

const char *verify_receipt_lookup(uint32_t mode, const uint8_t *raw, size_t length) {
    return verify_bounded_packet(mode, raw, length, 36 + 16 * 1024 * 1024, safevote_lean_receipt_lookup_v1);
}

const char *observer_continuity(uint32_t mode, const uint8_t *raw, size_t length) {
    return verify_bounded_packet(mode, raw, length, 9216, safevote_lean_observer_continuity_v1);
}

const char *verify_amended_receipt(uint32_t mode, const uint8_t *raw, size_t length) {
    return verify_bounded_packet(mode, raw, length, 36 + 16 * 1024 * 1024, safevote_lean_amended_receipt_v1);
}

const char *verify_tally(uint32_t mode, const uint8_t *raw, size_t length) {
    return verify_packet(mode, raw, length, sv_format2_tally);
}

const char *verify_open_tally(uint32_t mode, const uint8_t *raw, size_t length) {
    return verify_bounded_packet(mode, raw, length, 82 * 1024 * 1024, safevote_lean_open_tally_v1);
}

const char *verify_disposition(uint32_t mode, const uint8_t *raw, size_t length) {
    return verify_packet(mode, raw, length, safevote_lean_disposition_v1);
}

const char *verify_amended_tally(uint32_t mode, const uint8_t *raw, size_t length) {
    return verify_packet(mode, raw, length, safevote_lean_amended_tally_v1);
}

const char *verify_amended_canvass(uint32_t mode, const uint8_t *raw, size_t length) {
    return verify_packet(mode, raw, length, safevote_lean_amended_canvass_v1);
}

const char *verify_opening(uint32_t mode, const uint8_t *raw, size_t length) {
    return verify_packet(mode, raw, length, safevote_lean_opening_v1);
}

const char *verify_admissions(uint32_t mode, const uint8_t *raw, size_t length) {
    return verify_packet(mode, raw, length, safevote_lean_admissions_v1);
}

const char *verify_definition(uint32_t mode, const uint8_t *raw, size_t length) {
    return verify_packet(mode, raw, length, safevote_lean_definition_v1);
}

const char *verify_amended_ballot(uint32_t mode, const uint8_t *raw, size_t length) {
    return verify_packet(mode, raw, length, safevote_lean_amended_ballot_v1);
}

extern lean_object *safevote_lean_pending_v1(uint32_t, lean_object *);
extern lean_object *safevote_lean_pending_pair_v1(uint32_t, lean_object *);

/* Keep private selector and pending-ballot input alive until its copy is cleared. */
static const char *private_packet(uint32_t mode, const uint8_t *raw, size_t length,
                           lean_object *(*check)(uint32_t, lean_object *)) {
    if (mode > 1) return NULL;
    if (answer) lean_dec(answer);
    lean_object *input = copy(raw, length);
    lean_inc(input);
    answer = check(mode, input);
    volatile uint8_t *bytes = lean_sarray_cptr(input);
    for (size_t i = 0; i < length; ++i) bytes[i] = 0;
    lean_dec(input);
    return lean_string_cstr(answer);
}

const char *verify_open_receipt(uint32_t mode, const uint8_t *raw, size_t length) {
    if (length > 64 + 36 + 82 * 1024 * 1024) return NULL;
    return private_packet(mode, raw, length, safevote_lean_open_receipt_v1);
}

const char *check_pending(uint32_t mode, const uint8_t *raw, size_t length) {
    if (length > 64 + 72 + 2 * 16 * 1024 * 1024) return NULL;
    return private_packet(mode, raw, length, safevote_lean_pending_v1);
}

const char *check_pending_pair(uint32_t mode, const uint8_t *raw, size_t length) {
    if (length > 64 + 76 + 3 * 16 * 1024 * 1024) return NULL;
    return private_packet(mode, raw, length, safevote_lean_pending_pair_v1);
}

extern lean_object *safevote_lean_agreement_v1(uint32_t, lean_object *);
extern lean_object *safevote_lean_amended_agreement_v1(uint32_t, lean_object *);
extern lean_object *safevote_lean_agreement_report_v1(uint32_t, lean_object *);
extern lean_object *safevote_lean_amended_agreement_report_v1(uint32_t, lean_object *);

/* Pins, a big-endian left length and two public SVT1 or SVX1 packets.
   Lean checks the per-packet bounds before verifying either tally. */
static const char *verify_pair(uint32_t mode, const uint8_t *raw, size_t length,
                               lean_object *(*check)(uint32_t, lean_object *)) {
    if (mode > 1 || length > 68 + 2 * 16 * 1024 * 1024) return NULL;
    if (answer) lean_dec(answer);
    answer = check(mode, copy(raw, length));
    return lean_string_cstr(answer);
}

const char *verify_agreement(uint32_t mode, const uint8_t *raw, size_t length) {
    return verify_pair(mode, raw, length, safevote_lean_agreement_v1);
}

const char *verify_amended_agreement(uint32_t mode, const uint8_t *raw, size_t length) {
    return verify_pair(mode, raw, length, safevote_lean_amended_agreement_v1);
}

const char *verify_agreement_report(uint32_t mode, const uint8_t *raw, size_t length) {
    return verify_pair(mode, raw, length, safevote_lean_agreement_report_v1);
}

const char *verify_amended_agreement_report(uint32_t mode, const uint8_t *raw, size_t length) {
    return verify_pair(mode, raw, length, safevote_lean_amended_agreement_report_v1);
}

extern lean_object *safevote_lean_review_v1(uint32_t, lean_object *);

/* Two pins, a framed reviewer policy and a pair of public packets. Lean
   enforces the policy-dependent limit on each source envelope or bare tally. */
const char *verify_review(uint32_t mode, const uint8_t *raw, size_t length) {
    if (mode > 1 || length > 68 + 4191 + 4 + 2 * (16 * 1024 * 1024 + 3417)) return NULL;
    if (answer) lean_dec(answer);
    answer = safevote_lean_review_v1(mode, copy(raw, length));
    return lean_string_cstr(answer);
}
