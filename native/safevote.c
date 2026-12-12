#include "safevote.h"
#include "safevote_draft.h"
#include <lean/lean.h>
#include <pthread.h>
#include <stdlib.h>
#include <string.h>

/* Generated ABI for the Lean version in lean-toolchain. The public header has
   no dependency on Lean object layout or its reference-counting conventions. */
extern lean_obj_res safevote_lean_decode_log_entry_v1(lean_obj_arg);
extern lean_obj_res initialize_safevote_SafeVote_Format2_EntryCodec(uint8_t builtin);
extern lean_obj_res initialize_safevote_SafeVote_Format2_Recorded(uint8_t builtin);
extern lean_obj_res initialize_safevote_SafeVote_Format2_TallyReport(uint8_t builtin);
extern lean_obj_res initialize_safevote_SafeVote_Format2_OpenTallyReport(uint8_t builtin);
extern lean_obj_res initialize_safevote_SafeVote_Format2_Disposition(uint8_t builtin);
extern lean_obj_res initialize_safevote_SafeVote_Format2_Receipt(uint8_t builtin);
extern lean_obj_res initialize_safevote_SafeVote_Format2_OpenReceipt(uint8_t builtin);
extern lean_obj_res initialize_safevote_SafeVote_Format2_AmendedReceipt(uint8_t builtin);
extern lean_obj_res initialize_safevote_SafeVote_Format2_DefinitionReport(uint8_t builtin);
extern lean_obj_res initialize_safevote_SafeVote_Format2_AdmissionReport(uint8_t builtin);
extern lean_obj_res initialize_safevote_SafeVote_Format2_Pending(uint8_t builtin);
extern lean_obj_res initialize_safevote_SafeVote_Format2_ObserverHistory(uint8_t builtin);
extern lean_obj_res initialize_safevote_SafeVote_Format2_OpeningReport(uint8_t builtin);
extern lean_obj_res initialize_safevote_SafeVote_Format2_AmendedCanvass(uint8_t builtin);
extern lean_obj_res initialize_safevote_SafeVote_Format2_AmendedTally(uint8_t builtin);
extern lean_obj_res initialize_safevote_SafeVote_Format2_Review(uint8_t builtin);
extern lean_obj_res initialize_safevote_SafeVote_Format2_PrivateDraft(uint8_t builtin);
extern lean_obj_res safevote_lean_draft_present_v1(lean_obj_arg, lean_obj_arg, lean_obj_arg,
                                                  lean_obj_arg, lean_obj_arg);
extern lean_obj_res safevote_lean_draft_refresh_v1(lean_obj_arg, lean_obj_arg, lean_obj_arg,
                                                  lean_obj_arg, lean_obj_arg, lean_obj_arg);
extern lean_obj_res safevote_lean_draft_reissue_v1(lean_obj_arg, lean_obj_arg, lean_obj_arg,
                                                  lean_obj_arg, lean_obj_arg, lean_obj_arg,
                                                  lean_obj_arg);
typedef lean_obj_res draft_prepare_fn(lean_obj_arg, lean_obj_arg, lean_obj_arg, lean_obj_arg,
                                      lean_obj_arg, lean_obj_arg, lean_obj_arg);
extern draft_prepare_fn safevote_lean_draft_begin_v1;
extern draft_prepare_fn safevote_lean_draft_select_v1;
extern lean_obj_res safevote_lean_draft_finish_v1(lean_obj_arg, lean_obj_arg, lean_obj_arg,
                                                 lean_obj_arg, lean_obj_arg);
extern lean_obj_res safevote_lean_draft_cancel_v1(lean_obj_arg);
extern lean_obj_res safevote_lean_review_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_amended_tally_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_amended_canvass_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_admissions_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_pending_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_pending_pair_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_observer_history_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_observer_recency_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_opening_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_definition_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_amended_ballot_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_agreement_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_agreement_report_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_amended_agreement_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_amended_agreement_report_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_disposition_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_receipt_lookup_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_open_receipt_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_amended_receipt_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_tally_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_open_tally_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_recorded_v1(uint32_t mode, lean_obj_arg bytes);
extern lean_obj_res safevote_lean_extension_v1(uint32_t mode, lean_obj_arg bytes);
extern void lean_initialize_thread(void);
extern void lean_finalize_thread(void);

static pthread_once_t once = PTHREAD_ONCE_INIT;
static pthread_key_t attached;
static int ready;
static char thread_marker;

static void detach(void *marker) {
    (void)marker;
    lean_finalize_thread();
}

static void initialize(void) {
    if (pthread_key_create(&attached, detach) != 0) return;
    lean_object *res = initialize_safevote_SafeVote_Format2_Recorded(1);
    ready = lean_io_result_is_ok(res);
    lean_dec_ref(res);
    if (!ready) return;
    res = initialize_safevote_SafeVote_Format2_EntryCodec(1);
    ready = lean_io_result_is_ok(res);
    lean_dec_ref(res);
    if (!ready) return;
    res = initialize_safevote_SafeVote_Format2_TallyReport(1);
    ready = lean_io_result_is_ok(res);
    lean_dec_ref(res);
    if (!ready) return;
    res = initialize_safevote_SafeVote_Format2_OpenTallyReport(1);
    ready = lean_io_result_is_ok(res);
    lean_dec_ref(res);
    if (!ready) return;
    res = initialize_safevote_SafeVote_Format2_Disposition(1);
    ready = lean_io_result_is_ok(res);
    lean_dec_ref(res);
    if (!ready) return;
    res = initialize_safevote_SafeVote_Format2_Receipt(1);
    ready = lean_io_result_is_ok(res);
    lean_dec_ref(res);
    if (!ready) return;
    res = initialize_safevote_SafeVote_Format2_OpenReceipt(1);
    ready = lean_io_result_is_ok(res);
    lean_dec_ref(res);
    if (!ready) return;
    res = initialize_safevote_SafeVote_Format2_AmendedReceipt(1);
    ready = lean_io_result_is_ok(res);
    lean_dec_ref(res);
    if (!ready) return;
    res = initialize_safevote_SafeVote_Format2_DefinitionReport(1);
    ready = lean_io_result_is_ok(res);
    lean_dec_ref(res);
    if (!ready) return;
    res = initialize_safevote_SafeVote_Format2_AdmissionReport(1);
    ready = lean_io_result_is_ok(res);
    lean_dec_ref(res);
    if (!ready) return;
    res = initialize_safevote_SafeVote_Format2_Pending(1);
    ready = lean_io_result_is_ok(res);
    lean_dec_ref(res);
    if (!ready) return;
    res = initialize_safevote_SafeVote_Format2_ObserverHistory(1);
    ready = lean_io_result_is_ok(res);
    lean_dec_ref(res);
    if (!ready) return;
    res = initialize_safevote_SafeVote_Format2_OpeningReport(1);
    ready = lean_io_result_is_ok(res);
    lean_dec_ref(res);
    if (!ready) return;
    res = initialize_safevote_SafeVote_Format2_AmendedCanvass(1);
    ready = lean_io_result_is_ok(res);
    lean_dec_ref(res);
    if (!ready) return;
    res = initialize_safevote_SafeVote_Format2_AmendedTally(1);
    ready = lean_io_result_is_ok(res);
    lean_dec_ref(res);
    if (!ready) return;
    res = initialize_safevote_SafeVote_Format2_Review(1);
    ready = lean_io_result_is_ok(res);
    lean_dec_ref(res);
    if (!ready) return;
    res = initialize_safevote_SafeVote_Format2_PrivateDraft(1);
    ready = lean_io_result_is_ok(res);
    lean_dec_ref(res);
    if (ready) lean_io_mark_end_initialization();
}

static int attach(void) {
    if (pthread_once(&once, initialize) != 0 || !ready) return SAFEVOTE_RUNTIME;
    if (!pthread_getspecific(attached)) {
        if (pthread_setspecific(attached, &thread_marker) != 0) return SAFEVOTE_RUNTIME;
        lean_initialize_thread();
    }
    return SAFEVOTE_RESPONSE;
}

static void clear_bytes(void *data, size_t length) {
    volatile uint8_t *bytes = data;
    for (size_t i = 0; i < length; ++i) bytes[i] = 0;
}

/* One owned reference. A returned value may still share storage with a
   session, another thread or a constant. Never change that storage. */
static void release_private_bytes(lean_obj_arg bytes) {
    if (lean_is_exclusive(bytes)) clear_bytes(lean_sarray_cptr(bytes), lean_sarray_size(bytes));
    lean_dec_ref(bytes);
}

/* Both response paths use the same length-free public deallocator. Keep
   the size private and preserve malloc alignment for the returned bytes. */
union reply_header {
    size_t length;
    max_align_t alignment;
};

static uint8_t *allocate_reply(size_t len) {
    if (len > SIZE_MAX - sizeof(union reply_header)) return NULL;
    union reply_header *header = malloc(sizeof *header + len);
    if (!header) return NULL;
    header->length = len;
    return (uint8_t *)(header + 1);
}

static int copy_reply(lean_obj_arg text, uint8_t **response, size_t *response_len) {
    size_t len = lean_string_size(text) - 1;
    uint8_t *copy = allocate_reply(len);
    if (!copy) {
        lean_dec_ref(text);
        return SAFEVOTE_ALLOCATION;
    }
    memcpy(copy, lean_string_cstr(text), len);
    lean_dec_ref(text);
    *response = copy;
    *response_len = len;
    return SAFEVOTE_RESPONSE;
}

static int copy_bounded_reply(lean_obj_arg text, size_t limit,
                              uint8_t **response, size_t *response_len) {
    if (lean_string_size(text) - 1 > limit) {
        lean_dec_ref(text);
        return SAFEVOTE_RUNTIME;
    }
    return copy_reply(text, response, response_len);
}

int safevote_decode_log_entry_v1(const uint8_t *entry, size_t entry_len,
                                uint8_t **response, size_t *response_len) {
    if (!response || !response_len) return SAFEVOTE_ARGUMENT;
    *response = NULL;
    *response_len = 0;
    if (entry_len && !entry) return SAFEVOTE_ARGUMENT;
    if (entry_len > SAFEVOTE_MAX_LOG_ENTRY_BYTES_V1) return SAFEVOTE_TOO_LARGE;
    int status = attach();
    if (status != SAFEVOTE_RESPONSE) return status;
    lean_object *input = lean_alloc_sarray(1, entry_len, entry_len);
    if (entry_len) memcpy(lean_sarray_cptr(input), entry, entry_len);
    return copy_bounded_reply(safevote_lean_decode_log_entry_v1(input),
                              SAFEVOTE_MAX_LOG_ENTRY_RESPONSE_BYTES_V1, response, response_len);
}

/* All callers check the per-field length before allocating the request. */
static uint8_t *put_frame(uint8_t *dest, const uint8_t *field, size_t length) {
    dest[0] = (uint8_t)(length >> 24);
    dest[1] = (uint8_t)(length >> 16);
    dest[2] = (uint8_t)(length >> 8);
    dest[3] = (uint8_t)length;
    memcpy(dest + 4, field, length);
    return dest + 4 + length;
}

enum evidence_kind {
    VERIFY_RECORDED, VERIFY_EXTENSION, VERIFY_TALLY, VERIFY_OPEN_TALLY, VERIFY_DISPOSITION,
    VERIFY_RECEIPT_LOOKUP, VERIFY_OPEN_RECEIPT, VERIFY_AMENDED_RECEIPT,
    VERIFY_AGREEMENT, VERIFY_AMENDED_AGREEMENT,
    VERIFY_AGREEMENT_REPORT, VERIFY_AMENDED_AGREEMENT_REPORT,
    VERIFY_DEFINITION, VERIFY_AMENDED_BALLOT, VERIFY_ADMISSIONS, VERIFY_OPENING, VERIFY_AMENDED_CANVASS,
    VERIFY_AMENDED_TALLY, CHECK_PENDING, CHECK_PENDING_PAIR, VERIFY_OBSERVER_HISTORY,
    ASSESS_OBSERVER_HISTORY
};

static int verify_pinned(uint32_t mode, enum evidence_kind operation,
                         const uint8_t *definition_pin, size_t definition_pin_len,
                         const uint8_t *election_code, size_t election_code_len,
                         const uint8_t *evidence, size_t evidence_len,
                         const uint8_t *later, size_t later_len,
                         uint8_t **response, size_t *response_len) {
    if (!response || !response_len) return SAFEVOTE_ARGUMENT;
    *response = NULL;
    *response_len = 0;
    const int agreement = operation == VERIFY_AGREEMENT || operation == VERIFY_AMENDED_AGREEMENT ||
        operation == VERIFY_AGREEMENT_REPORT || operation == VERIFY_AMENDED_AGREEMENT_REPORT;
    const int compare = operation == VERIFY_EXTENSION || agreement;
    const size_t limit = operation == CHECK_PENDING_PAIR ? SAFEVOTE_MAX_PENDING_PAIR_BYTES_V1
        : operation == VERIFY_OPEN_TALLY ? SAFEVOTE_MAX_OPEN_TALLY_BYTES_V1
        : operation == VERIFY_RECEIPT_LOOKUP ? SAFEVOTE_MAX_RECEIPT_LOOKUP_BYTES_V1
        : operation == VERIFY_OPEN_RECEIPT ? SAFEVOTE_MAX_OPEN_RECEIPT_BYTES_V1
        : operation == VERIFY_AMENDED_RECEIPT ? SAFEVOTE_MAX_AMENDED_RECEIPT_BYTES_V1
        : operation == CHECK_PENDING ? SAFEVOTE_MAX_PENDING_BYTES_V1
        : operation == ASSESS_OBSERVER_HISTORY ? SAFEVOTE_MAX_OBSERVER_RECENCY_BYTES_V1
        : operation == VERIFY_OBSERVER_HISTORY ? SAFEVOTE_MAX_OBSERVER_HISTORY_BYTES_V1
        : operation == VERIFY_DEFINITION || operation == VERIFY_AMENDED_BALLOT ||
        operation == VERIFY_ADMISSIONS || operation == VERIFY_OPENING ||
        operation == VERIFY_AMENDED_CANVASS
        ? SAFEVOTE_MAX_DEFINITION_BYTES_V1
        : agreement || operation == VERIFY_TALLY || operation == VERIFY_DISPOSITION ||
          operation == VERIFY_AMENDED_TALLY
        ? SAFEVOTE_MAX_TALLY_BYTES_V1 : SAFEVOTE_MAX_RECORDED_BYTES_V1;
    if (mode > 1 || !definition_pin || definition_pin_len != SAFEVOTE_PIN_BYTES_V1 ||
        !election_code || election_code_len != SAFEVOTE_PIN_BYTES_V1 ||
        (!evidence && evidence_len) ||
        (compare && (!evidence_len || !later || !later_len))) return SAFEVOTE_ARGUMENT;
    if (evidence_len > limit || later_len > limit) return SAFEVOTE_TOO_LARGE;
    int status = attach();
    if (status != SAFEVOTE_RESPONSE) return status;

    size_t length = definition_pin_len + election_code_len + evidence_len + (compare ? 4 + later_len : 0);
    lean_object *bytes = lean_alloc_sarray(1, length, length);
    uint8_t *dest = lean_sarray_cptr(bytes);
    memcpy(dest, definition_pin, definition_pin_len);
    memcpy(dest + definition_pin_len, election_code, election_code_len);
    dest += definition_pin_len + election_code_len;
    if (compare) {
        /* Only the first packet needs a length. The second consumes the rest. */
        dest = put_frame(dest, evidence, evidence_len);
        memcpy(dest, later, later_len);
        if (operation == VERIFY_AMENDED_AGREEMENT)
            return copy_reply(safevote_lean_amended_agreement_v1(mode, bytes), response, response_len);
        if (operation == VERIFY_AGREEMENT)
            return copy_reply(safevote_lean_agreement_v1(mode, bytes), response, response_len);
        if (operation == VERIFY_AMENDED_AGREEMENT_REPORT)
            return copy_reply(safevote_lean_amended_agreement_report_v1(mode, bytes), response, response_len);
        if (operation == VERIFY_AGREEMENT_REPORT)
            return copy_reply(safevote_lean_agreement_report_v1(mode, bytes), response, response_len);
        return copy_reply(safevote_lean_extension_v1(mode, bytes), response, response_len);
    }
    if (evidence_len) memcpy(dest, evidence, evidence_len);
    if (operation == VERIFY_AMENDED_TALLY)
        return copy_reply(safevote_lean_amended_tally_v1(mode, bytes), response, response_len);
    if (operation == VERIFY_AMENDED_CANVASS)
        return copy_reply(safevote_lean_amended_canvass_v1(mode, bytes), response, response_len);
    if (operation == VERIFY_ADMISSIONS)
        return copy_reply(safevote_lean_admissions_v1(mode, bytes), response, response_len);
    const int receipt = operation == VERIFY_RECEIPT_LOOKUP || operation == VERIFY_OPEN_RECEIPT ||
        operation == VERIFY_AMENDED_RECEIPT;
    if (operation == CHECK_PENDING || operation == CHECK_PENDING_PAIR || receipt) {
        /* Keep ownership of the private input copy until we can clear it. */
        lean_inc(bytes);
        lean_object *reply = operation == CHECK_PENDING_PAIR
            ? safevote_lean_pending_pair_v1(mode, bytes)
            : operation == VERIFY_RECEIPT_LOOKUP ? safevote_lean_receipt_lookup_v1(mode, bytes)
            : operation == VERIFY_OPEN_RECEIPT ? safevote_lean_open_receipt_v1(mode, bytes)
            : operation == VERIFY_AMENDED_RECEIPT ? safevote_lean_amended_receipt_v1(mode, bytes)
            : safevote_lean_pending_v1(mode, bytes);
        release_private_bytes(bytes);
        if (operation == CHECK_PENDING_PAIR)
            return copy_bounded_reply(reply, SAFEVOTE_MAX_PENDING_PAIR_RESPONSE_BYTES_V1,
                                      response, response_len);
        if (receipt)
            return copy_bounded_reply(reply, SAFEVOTE_MAX_TALLY_BYTES_V1, response, response_len);
        return copy_reply(reply, response, response_len);
    }
    if (operation == VERIFY_OBSERVER_HISTORY)
        return copy_bounded_reply(safevote_lean_observer_history_v1(mode, bytes),
                                  SAFEVOTE_MAX_OBSERVER_HISTORY_RESPONSE_BYTES_V1,
                                  response, response_len);
    if (operation == ASSESS_OBSERVER_HISTORY)
        return copy_bounded_reply(safevote_lean_observer_recency_v1(mode, bytes),
                                  SAFEVOTE_MAX_OBSERVER_HISTORY_RESPONSE_BYTES_V1,
                                  response, response_len);
    if (operation == VERIFY_OPENING)
        return copy_reply(safevote_lean_opening_v1(mode, bytes), response, response_len);
    if (operation == VERIFY_DEFINITION)
        return copy_reply(safevote_lean_definition_v1(mode, bytes), response, response_len);
    if (operation == VERIFY_AMENDED_BALLOT)
        return copy_reply(safevote_lean_amended_ballot_v1(mode, bytes), response, response_len);
    if (operation == VERIFY_DISPOSITION)
        return copy_reply(safevote_lean_disposition_v1(mode, bytes), response, response_len);
    if (operation == VERIFY_OPEN_TALLY)
        return copy_bounded_reply(safevote_lean_open_tally_v1(mode, bytes),
                                  SAFEVOTE_MAX_OPEN_TALLY_RESPONSE_BYTES_V1, response, response_len);
    if (operation == VERIFY_TALLY)
        return copy_reply(safevote_lean_tally_v1(mode, bytes), response, response_len);
    return copy_reply(safevote_lean_recorded_v1(mode, bytes), response, response_len);
}

int safevote_verify_recorded_v1(uint32_t mode,
                                const uint8_t *definition_pin, size_t definition_pin_len,
                                const uint8_t *election_code, size_t election_code_len,
                                const uint8_t *evidence, size_t evidence_len,
                                uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, VERIFY_RECORDED, definition_pin, definition_pin_len,
                         election_code, election_code_len, evidence, evidence_len,
                         NULL, 0, response, response_len);
}

int safevote_verify_tally_v1(uint32_t mode,
                             const uint8_t *definition_pin, size_t definition_pin_len,
                             const uint8_t *election_code, size_t election_code_len,
                             const uint8_t *evidence, size_t evidence_len,
                             uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, VERIFY_TALLY, definition_pin, definition_pin_len,
                         election_code, election_code_len, evidence, evidence_len,
                         NULL, 0, response, response_len);
}

int safevote_verify_open_tally_v1(uint32_t mode,
                                  const uint8_t *definition_pin, size_t definition_pin_len,
                                  const uint8_t *election_code, size_t election_code_len,
                                  const uint8_t *evidence, size_t evidence_len,
                                  uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, VERIFY_OPEN_TALLY, definition_pin, definition_pin_len,
                         election_code, election_code_len, evidence, evidence_len,
                         NULL, 0, response, response_len);
}

int safevote_verify_disposition_v1(uint32_t mode,
                                   const uint8_t *definition_pin, size_t definition_pin_len,
                                   const uint8_t *election_code, size_t election_code_len,
                                   const uint8_t *evidence, size_t evidence_len,
                                   uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, VERIFY_DISPOSITION, definition_pin, definition_pin_len,
                         election_code, election_code_len, evidence, evidence_len,
                         NULL, 0, response, response_len);
}

int safevote_verify_receipt_lookup_v1(uint32_t mode,
                                      const uint8_t *definition_pin, size_t definition_pin_len,
                                      const uint8_t *election_code, size_t election_code_len,
                                      const uint8_t *evidence, size_t evidence_len,
                                      uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, VERIFY_RECEIPT_LOOKUP, definition_pin, definition_pin_len,
                         election_code, election_code_len, evidence, evidence_len,
                         NULL, 0, response, response_len);
}

int safevote_verify_open_receipt_v1(uint32_t mode,
                                    const uint8_t *definition_pin, size_t definition_pin_len,
                                    const uint8_t *election_code, size_t election_code_len,
                                    const uint8_t *evidence, size_t evidence_len,
                                    uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, VERIFY_OPEN_RECEIPT, definition_pin, definition_pin_len,
                         election_code, election_code_len, evidence, evidence_len,
                         NULL, 0, response, response_len);
}

int safevote_verify_amended_receipt_v1(uint32_t mode,
                                       const uint8_t *definition_pin, size_t definition_pin_len,
                                       const uint8_t *election_code, size_t election_code_len,
                                       const uint8_t *evidence, size_t evidence_len,
                                       uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, VERIFY_AMENDED_RECEIPT, definition_pin, definition_pin_len,
                         election_code, election_code_len, evidence, evidence_len,
                         NULL, 0, response, response_len);
}

int safevote_verify_definition_v1(uint32_t mode,
                                  const uint8_t *definition_pin, size_t definition_pin_len,
                                  const uint8_t *election_code, size_t election_code_len,
                                  const uint8_t *evidence, size_t evidence_len,
                                  uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, VERIFY_DEFINITION, definition_pin, definition_pin_len,
                         election_code, election_code_len, evidence, evidence_len,
                         NULL, 0, response, response_len);
}

int safevote_verify_admissions_v1(uint32_t mode,
                                  const uint8_t *definition_pin, size_t definition_pin_len,
                                  const uint8_t *election_code, size_t election_code_len,
                                  const uint8_t *evidence, size_t evidence_len,
                                  uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, VERIFY_ADMISSIONS, definition_pin, definition_pin_len,
                         election_code, election_code_len, evidence, evidence_len,
                         NULL, 0, response, response_len);
}

int safevote_check_pending_v1(uint32_t mode,
                              const uint8_t *definition_pin, size_t definition_pin_len,
                              const uint8_t *election_code, size_t election_code_len,
                              const uint8_t *evidence, size_t evidence_len,
                              uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, CHECK_PENDING, definition_pin, definition_pin_len,
                         election_code, election_code_len, evidence, evidence_len,
                         NULL, 0, response, response_len);
}

int safevote_check_pending_pair_v1(uint32_t mode,
                                   const uint8_t *definition_pin, size_t definition_pin_len,
                                   const uint8_t *election_code, size_t election_code_len,
                                   const uint8_t *evidence, size_t evidence_len,
                                   uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, CHECK_PENDING_PAIR, definition_pin, definition_pin_len,
                         election_code, election_code_len, evidence, evidence_len,
                         NULL, 0, response, response_len);
}

int safevote_verify_observer_history_v1(uint32_t mode,
                                        const uint8_t *definition_pin, size_t definition_pin_len,
                                        const uint8_t *election_code, size_t election_code_len,
                                        const uint8_t *evidence, size_t evidence_len,
                                        uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, VERIFY_OBSERVER_HISTORY, definition_pin, definition_pin_len,
                         election_code, election_code_len, evidence, evidence_len,
                         NULL, 0, response, response_len);
}

int safevote_assess_observer_history_v1(uint32_t mode,
                                        const uint8_t *definition_pin, size_t definition_pin_len,
                                        const uint8_t *election_code, size_t election_code_len,
                                        const uint8_t *evidence, size_t evidence_len,
                                        uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, ASSESS_OBSERVER_HISTORY, definition_pin, definition_pin_len,
                         election_code, election_code_len, evidence, evidence_len,
                         NULL, 0, response, response_len);
}

int safevote_verify_opening_v1(uint32_t mode,
                               const uint8_t *definition_pin, size_t definition_pin_len,
                               const uint8_t *election_code, size_t election_code_len,
                               const uint8_t *evidence, size_t evidence_len,
                               uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, VERIFY_OPENING, definition_pin, definition_pin_len,
                         election_code, election_code_len, evidence, evidence_len,
                         NULL, 0, response, response_len);
}

int safevote_verify_amended_canvass_v1(uint32_t mode,
                                       const uint8_t *definition_pin, size_t definition_pin_len,
                                       const uint8_t *election_code, size_t election_code_len,
                                       const uint8_t *evidence, size_t evidence_len,
                                       uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, VERIFY_AMENDED_CANVASS, definition_pin, definition_pin_len,
                         election_code, election_code_len, evidence, evidence_len,
                         NULL, 0, response, response_len);
}

int safevote_verify_amended_tally_v1(uint32_t mode,
                                     const uint8_t *definition_pin, size_t definition_pin_len,
                                     const uint8_t *election_code, size_t election_code_len,
                                     const uint8_t *evidence, size_t evidence_len,
                                     uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, VERIFY_AMENDED_TALLY, definition_pin, definition_pin_len,
                         election_code, election_code_len, evidence, evidence_len,
                         NULL, 0, response, response_len);
}

int safevote_verify_amended_ballot_v1(uint32_t mode,
                                      const uint8_t *definition_pin, size_t definition_pin_len,
                                      const uint8_t *election_code, size_t election_code_len,
                                      const uint8_t *evidence, size_t evidence_len,
                                      uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, VERIFY_AMENDED_BALLOT, definition_pin, definition_pin_len,
                         election_code, election_code_len, evidence, evidence_len,
                         NULL, 0, response, response_len);
}

int safevote_verify_agreement_v1(uint32_t mode,
                                 const uint8_t *definition_pin, size_t definition_pin_len,
                                 const uint8_t *election_code, size_t election_code_len,
                                 const uint8_t *left, size_t left_len,
                                 const uint8_t *right, size_t right_len,
                                 uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, VERIFY_AGREEMENT, definition_pin, definition_pin_len,
                         election_code, election_code_len, left, left_len,
                         right, right_len, response, response_len);
}

int safevote_verify_amended_agreement_v1(uint32_t mode,
                                 const uint8_t *definition_pin, size_t definition_pin_len,
                                 const uint8_t *election_code, size_t election_code_len,
                                 const uint8_t *left, size_t left_len,
                                 const uint8_t *right, size_t right_len,
                                 uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, VERIFY_AMENDED_AGREEMENT, definition_pin, definition_pin_len,
                         election_code, election_code_len, left, left_len,
                         right, right_len, response, response_len);
}

int safevote_verify_agreement_report_v1(uint32_t mode,
                                 const uint8_t *definition_pin, size_t definition_pin_len,
                                 const uint8_t *election_code, size_t election_code_len,
                                 const uint8_t *left, size_t left_len,
                                 const uint8_t *right, size_t right_len,
                                 uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, VERIFY_AGREEMENT_REPORT, definition_pin, definition_pin_len,
                         election_code, election_code_len, left, left_len,
                         right, right_len, response, response_len);
}

int safevote_verify_amended_agreement_report_v1(uint32_t mode,
                                 const uint8_t *definition_pin, size_t definition_pin_len,
                                 const uint8_t *election_code, size_t election_code_len,
                                 const uint8_t *left, size_t left_len,
                                 const uint8_t *right, size_t right_len,
                                 uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, VERIFY_AMENDED_AGREEMENT_REPORT, definition_pin, definition_pin_len,
                         election_code, election_code_len, left, left_len,
                         right, right_len, response, response_len);
}

int safevote_verify_review_v1(uint32_t mode,
                              const uint8_t *definition_pin, size_t definition_pin_len,
                              const uint8_t *election_code, size_t election_code_len,
                              const uint8_t *policy, size_t policy_len,
                              const uint8_t *left, size_t left_len,
                              const uint8_t *right, size_t right_len,
                              uint8_t **response, size_t *response_len) {
    if (!response || !response_len) return SAFEVOTE_ARGUMENT;
    *response = NULL;
    *response_len = 0;
    const int sources = policy_len == SAFEVOTE_REVIEW_SOURCE_POLICY_BYTES_V1;
    if (mode > 1 || !definition_pin || definition_pin_len != SAFEVOTE_PIN_BYTES_V1 ||
        !election_code || election_code_len != SAFEVOTE_PIN_BYTES_V1 ||
        !policy || (!sources && policy_len != SAFEVOTE_REVIEW_POLICY_BYTES_V1) ||
        !left || !left_len || !right || !right_len) return SAFEVOTE_ARGUMENT;
    const size_t limit = SAFEVOTE_MAX_TALLY_BYTES_V1 +
        (sources ? SAFEVOTE_REVIEW_SOURCE_OVERHEAD_V1 : 0);
    if (left_len > limit || right_len > limit) return SAFEVOTE_TOO_LARGE;
    int status = attach();
    if (status != SAFEVOTE_RESPONSE) return status;
    size_t length = definition_pin_len + election_code_len + 4 + policy_len + 4 + left_len + right_len;
    lean_object *bytes = lean_alloc_sarray(1, length, length);
    uint8_t *dest = lean_sarray_cptr(bytes);
    memcpy(dest, definition_pin, definition_pin_len);
    memcpy(dest + definition_pin_len, election_code, election_code_len);
    dest = put_frame(dest + definition_pin_len + election_code_len, policy, policy_len);
    dest = put_frame(dest, left, left_len);
    memcpy(dest, right, right_len);
    return copy_reply(safevote_lean_review_v1(mode, bytes), response, response_len);
}

int safevote_verify_extension_v1(uint32_t mode,
                                 const uint8_t *definition_pin, size_t definition_pin_len,
                                 const uint8_t *election_code, size_t election_code_len,
                                 const uint8_t *earlier, size_t earlier_len,
                                 const uint8_t *later, size_t later_len,
                                 uint8_t **response, size_t *response_len) {
    return verify_pinned(mode, VERIFY_EXTENSION, definition_pin, definition_pin_len,
                         election_code, election_code_len, earlier, earlier_len,
                         later, later_len, response, response_len);
}

/* Private synthetic draft sessions. The handle owns one shared Lean token.
   Each BaseIO call consumes one additional reference and returns its value
   directly, without an IO.Result wrapper or an explicit world argument. */
struct safevote_draft_v1 {
    lean_object *token;
};

static lean_obj_res draft_bytes(const uint8_t *data, size_t len) {
    lean_object *bytes = lean_alloc_sarray(1, len, len);
    if (len) memcpy(lean_sarray_cptr(bytes), data, len);
    return bytes;
}

/* The exported Lean operation consumes one reference. Retain the other
   until it returns so we can clear the input copy if it is ours alone. */
static lean_obj_res private_input(const uint8_t *data, size_t len) {
    lean_object *bytes = draft_bytes(data, len);
    lean_inc_ref(bytes);
    return bytes;
}

/* The review bytes are borrowed from the pair. Take a separate reference
   and release the pair before checking for exclusive ownership. */
static void release_review(lean_obj_arg pair) {
    lean_object *bytes = lean_ctor_get(pair, 0);
    lean_inc_ref(bytes);
    lean_dec_ref(pair);
    release_private_bytes(bytes);
}

static int draft_outputs(uint8_t **response, size_t *response_len) {
    if (response) *response = NULL;
    if (response_len) *response_len = 0;
    return response && response_len;
}

static int draft_reply(b_lean_obj_arg bytes, uint8_t **response, size_t *response_len) {
    size_t len = lean_sarray_size(bytes);
    uint8_t *copy = allocate_reply(len);
    if (!copy) return SAFEVOTE_ALLOCATION;
    memcpy(copy, lean_sarray_cptr(bytes), len);
    *response = copy;
    *response_len = len;
    return SAFEVOTE_RESPONSE;
}

static int draft_public_fields(const uint8_t *definition_pin, size_t definition_pin_len,
                               const uint8_t *election_code, size_t election_code_len,
                               const uint8_t *handle, size_t handle_len,
                               const uint8_t *credential, size_t credential_len,
                               const uint8_t *evidence, size_t evidence_len) {
    if (!definition_pin || definition_pin_len != SAFEVOTE_PIN_BYTES_V1 ||
        !election_code || election_code_len != SAFEVOTE_PIN_BYTES_V1 ||
        !handle || handle_len != SAFEVOTE_PIN_BYTES_V1 ||
        (!credential && credential_len) || (!evidence && evidence_len)) return SAFEVOTE_ARGUMENT;
    if (credential_len > SAFEVOTE_DRAFT_MAX_CREDENTIAL_BYTES_V1 ||
        evidence_len > SAFEVOTE_MAX_DEFINITION_BYTES_V1) return SAFEVOTE_TOO_LARGE;
    return SAFEVOTE_RESPONSE;
}

int safevote_draft_present_v1(const uint8_t *definition_pin, size_t definition_pin_len,
                              const uint8_t *election_code, size_t election_code_len,
                              const uint8_t *handle, size_t handle_len,
                              const uint8_t *credential, size_t credential_len,
                              const uint8_t *evidence, size_t evidence_len,
                              uint8_t **response, size_t *response_len) {
    if (!draft_outputs(response, response_len)) return SAFEVOTE_ARGUMENT;
    int status = draft_public_fields(definition_pin, definition_pin_len, election_code, election_code_len,
                                     handle, handle_len, credential, credential_len, evidence, evidence_len);
    if (status != SAFEVOTE_RESPONSE) return status;
    status = attach();
    if (status != SAFEVOTE_RESPONSE) return status;
    lean_object *voter = private_input(handle, handle_len);
    lean_object *current = private_input(credential, credential_len);
    lean_object *reply = safevote_lean_draft_present_v1(
        draft_bytes(definition_pin, definition_pin_len), draft_bytes(election_code, election_code_len),
        voter, current, draft_bytes(evidence, evidence_len));
    release_private_bytes(voter);
    release_private_bytes(current);
    status = draft_reply(reply, response, response_len);
    release_private_bytes(reply);
    return status;
}

/* Keep an explicit operation flag. An empty or missing replacement must
   never turn reissue into an ordinary refresh of the same credential. */
static int draft_replay(int reissue,
                              const uint8_t *definition_pin, size_t definition_pin_len,
                              const uint8_t *election_code, size_t election_code_len,
                              const uint8_t *handle, size_t handle_len,
                              const uint8_t *credential, size_t credential_len,
                              const uint8_t *evidence, size_t evidence_len,
                              const uint8_t *next_evidence, size_t next_evidence_len,
                              const uint8_t *replacement, size_t replacement_len,
                              uint8_t **response, size_t *response_len) {
    if (!draft_outputs(response, response_len) || (!next_evidence && next_evidence_len) ||
        (!replacement && replacement_len)) return SAFEVOTE_ARGUMENT;
    int status = draft_public_fields(definition_pin, definition_pin_len, election_code, election_code_len,
                                     handle, handle_len, credential, credential_len, evidence, evidence_len);
    if (status != SAFEVOTE_RESPONSE) return status;
    if (next_evidence_len > SAFEVOTE_MAX_DEFINITION_BYTES_V1 ||
        replacement_len > SAFEVOTE_DRAFT_MAX_CREDENTIAL_BYTES_V1) return SAFEVOTE_TOO_LARGE;
    status = attach();
    if (status != SAFEVOTE_RESPONSE) return status;
    lean_object *pin = draft_bytes(definition_pin, definition_pin_len);
    lean_object *code = draft_bytes(election_code, election_code_len);
    lean_object *voter = private_input(handle, handle_len);
    lean_object *current = private_input(credential, credential_len);
    lean_object *next = reissue ? private_input(replacement, replacement_len) : NULL;
    lean_object *before = draft_bytes(evidence, evidence_len);
    lean_object *after = draft_bytes(next_evidence, next_evidence_len);
    lean_object *reply = reissue
        ? safevote_lean_draft_reissue_v1(pin, code, voter, current, before, after, next)
        : safevote_lean_draft_refresh_v1(pin, code, voter, current, before, after);
    release_private_bytes(voter);
    release_private_bytes(current);
    if (next) release_private_bytes(next);
    status = draft_reply(reply, response, response_len);
    release_private_bytes(reply);
    return status;
}

int safevote_draft_refresh_v1(const uint8_t *definition_pin, size_t definition_pin_len,
                              const uint8_t *election_code, size_t election_code_len,
                              const uint8_t *handle, size_t handle_len,
                              const uint8_t *credential, size_t credential_len,
                              const uint8_t *evidence, size_t evidence_len,
                              const uint8_t *next_evidence, size_t next_evidence_len,
                              uint8_t **response, size_t *response_len) {
    return draft_replay(0, definition_pin, definition_pin_len, election_code, election_code_len,
                        handle, handle_len, credential, credential_len, evidence, evidence_len,
                        next_evidence, next_evidence_len, NULL, 0, response, response_len);
}

int safevote_draft_reissue_v1(const uint8_t *definition_pin, size_t definition_pin_len,
                              const uint8_t *election_code, size_t election_code_len,
                              const uint8_t *handle, size_t handle_len,
                              const uint8_t *credential, size_t credential_len,
                              const uint8_t *evidence, size_t evidence_len,
                              const uint8_t *next_evidence, size_t next_evidence_len,
                              const uint8_t *replacement, size_t replacement_len,
                              uint8_t **response, size_t *response_len) {
    return draft_replay(1, definition_pin, definition_pin_len, election_code, election_code_len,
                        handle, handle_len, credential, credential_len, evidence, evidence_len,
                        next_evidence, next_evidence_len, replacement, replacement_len,
                        response, response_len);
}

static int draft_prepare(draft_prepare_fn *prepare,
                            const uint8_t *definition_pin, size_t definition_pin_len,
                            const uint8_t *election_code, size_t election_code_len,
                            const uint8_t *handle, size_t handle_len,
                            const uint8_t *credential, size_t credential_len,
                            const uint8_t *seed, size_t seed_len,
                            const uint8_t *choices, size_t choices_len,
                            const uint8_t *evidence, size_t evidence_len,
                            safevote_draft_v1 **draft,
                            uint8_t **response, size_t *response_len) {
    if (draft) *draft = NULL;
    if (!draft_outputs(response, response_len) || !draft ||
        !seed || seed_len != SAFEVOTE_DRAFT_SEED_BYTES_V1 || (!choices && choices_len))
        return SAFEVOTE_ARGUMENT;
    int status = draft_public_fields(definition_pin, definition_pin_len, election_code, election_code_len,
                                     handle, handle_len, credential, credential_len, evidence, evidence_len);
    if (status != SAFEVOTE_RESPONSE) return status;
    if (choices_len > SAFEVOTE_DRAFT_MAX_CHOICES_BYTES_V1) return SAFEVOTE_TOO_LARGE;
    status = attach();
    if (status != SAFEVOTE_RESPONSE) return status;
    lean_object *voter = private_input(handle, handle_len);
    lean_object *current = private_input(credential, credential_len);
    lean_object *entropy = private_input(seed, seed_len);
    lean_object *marks = private_input(choices, choices_len);
    lean_object *pair = prepare(
        draft_bytes(definition_pin, definition_pin_len), draft_bytes(election_code, election_code_len),
        voter, current, entropy, marks, draft_bytes(evidence, evidence_len));
    release_private_bytes(voter);
    release_private_bytes(current);
    release_private_bytes(entropy);
    release_private_bytes(marks);
    lean_object *option = lean_ctor_get(pair, 1);
    safevote_draft_v1 *owned = NULL;
    if (!lean_is_scalar(option)) {
        owned = malloc(sizeof *owned);
        if (!owned) {
            release_review(pair);
            return SAFEVOTE_ALLOCATION;
        }
    }
    status = draft_reply(lean_ctor_get(pair, 0), response, response_len);
    if (owned && status == SAFEVOTE_RESPONSE) {
        owned->token = lean_ctor_get(option, 0);
        lean_inc(owned->token);
        lean_mark_mt(owned->token);
        *draft = owned;
    } else if (owned) {
        clear_bytes(owned, sizeof *owned);
        free(owned);
    }
    release_review(pair);
    return status;
}

int safevote_draft_begin_v1(const uint8_t *definition_pin, size_t definition_pin_len,
                            const uint8_t *election_code, size_t election_code_len,
                            const uint8_t *handle, size_t handle_len,
                            const uint8_t *credential, size_t credential_len,
                            const uint8_t *seed, size_t seed_len,
                            const uint8_t *choices, size_t choices_len,
                            const uint8_t *evidence, size_t evidence_len,
                            safevote_draft_v1 **draft,
                            uint8_t **response, size_t *response_len) {
    return draft_prepare(safevote_lean_draft_begin_v1, definition_pin, definition_pin_len,
                         election_code, election_code_len, handle, handle_len, credential, credential_len,
                         seed, seed_len, choices, choices_len, evidence, evidence_len, draft,
                         response, response_len);
}

int safevote_draft_select_v1(const uint8_t *definition_pin, size_t definition_pin_len,
                            const uint8_t *election_code, size_t election_code_len,
                            const uint8_t *handle, size_t handle_len,
                            const uint8_t *credential, size_t credential_len,
                            const uint8_t *seed, size_t seed_len,
                            const uint8_t *selection, size_t selection_len,
                            const uint8_t *evidence, size_t evidence_len,
                            safevote_draft_v1 **draft,
                            uint8_t **response, size_t *response_len) {
    return draft_prepare(safevote_lean_draft_select_v1, definition_pin, definition_pin_len,
                         election_code, election_code_len, handle, handle_len, credential, credential_len,
                         seed, seed_len, selection, selection_len, evidence, evidence_len, draft,
                         response, response_len);
}

/* A valid handle implies process initialization succeeded. Even if this
   thread cannot register its TLS destructor, retire the token before
   returning an error by attaching temporarily and finalizing explicitly. */
static int draft_cancel(safevote_draft_v1 *draft, int status,
                        uint8_t **response, size_t *response_len) {
    int temporary = attach() != SAFEVOTE_RESPONSE;
    if (temporary) lean_initialize_thread();
    lean_inc(draft->token);
    lean_object *reply = safevote_lean_draft_cancel_v1(draft->token);
    if (status == SAFEVOTE_RESPONSE) status = draft_reply(reply, response, response_len);
    release_private_bytes(reply);
    if (temporary) lean_finalize_thread();
    return status;
}

int safevote_draft_cancel_v1(safevote_draft_v1 *draft,
                             uint8_t **response, size_t *response_len) {
    int valid = draft_outputs(response, response_len);
    if (!draft) return SAFEVOTE_ARGUMENT;
    return draft_cancel(draft, valid ? SAFEVOTE_RESPONSE : SAFEVOTE_ARGUMENT, response, response_len);
}

int safevote_draft_finish_v1(safevote_draft_v1 *draft,
                             const uint8_t *definition_pin, size_t definition_pin_len,
                             const uint8_t *election_code, size_t election_code_len,
                             const uint8_t *evidence, size_t evidence_len,
                             const uint8_t *signature, size_t signature_len,
                             uint8_t **response, size_t *response_len) {
    int valid = draft_outputs(response, response_len);
    if (!draft) return SAFEVOTE_ARGUMENT;
    if (!valid || !definition_pin || definition_pin_len != SAFEVOTE_PIN_BYTES_V1 ||
        !election_code || election_code_len != SAFEVOTE_PIN_BYTES_V1 ||
        (!evidence && evidence_len) || (!signature && signature_len))
        return draft_cancel(draft, SAFEVOTE_ARGUMENT, response, response_len);
    if (evidence_len > SAFEVOTE_MAX_DEFINITION_BYTES_V1 ||
        signature_len > SAFEVOTE_DRAFT_MAX_SIGNATURE_BYTES_V1)
        return draft_cancel(draft, SAFEVOTE_TOO_LARGE, response, response_len);
    int status = attach();
    if (status != SAFEVOTE_RESPONSE) return draft_cancel(draft, status, response, response_len);

    lean_object *proof = private_input(signature, signature_len);
    lean_inc(draft->token);
    lean_object *reply = safevote_lean_draft_finish_v1(draft->token,
        draft_bytes(definition_pin, definition_pin_len), draft_bytes(election_code, election_code_len),
        draft_bytes(evidence, evidence_len), proof);
    release_private_bytes(proof);
    status = draft_reply(reply, response, response_len);
    release_private_bytes(reply);
    return status;
}

void safevote_draft_free_v1(safevote_draft_v1 *draft) {
    if (!draft) return;
    int temporary = attach() != SAFEVOTE_RESPONSE;
    if (temporary) lean_initialize_thread();
    lean_dec(draft->token);
    if (temporary) lean_finalize_thread();
    clear_bytes(draft, sizeof *draft);
    free(draft);
}

void safevote_free_v1(uint8_t *response) {
    if (!response) return;
    union reply_header *header = (union reply_header *)response - 1;
    clear_bytes(header, sizeof *header + header->length);
    free(header);
}
