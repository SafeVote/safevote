#include "safevote.h"
#include <lean/lean.h>
#include <pthread.h>
#include <stdlib.h>
#include <string.h>

/* Generated ABI for the Lean version in lean-toolchain. The public header has
   no dependency on Lean object layout or its reference-counting conventions. */
extern lean_obj_res initialize_safevote_SafeVote_Box_Seal(uint8_t builtin);
extern lean_obj_res safevote_lean_eval_v1(lean_obj_arg bytes);
extern lean_obj_res safevote_lean_seal_v1(lean_obj_arg bytes);
extern size_t safevote_lean_limit_v1(uint8_t unused);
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
    /* Seal imports Stream, which initializes Wire for the public verifier too. */
    lean_object *res = initialize_safevote_SafeVote_Box_Seal(1);
    ready = lean_io_result_is_ok(res);
    lean_dec_ref(res);
    if (ready) lean_io_mark_end_initialization();
}

static int call_lean(lean_obj_res (*run)(lean_obj_arg),
                     const uint8_t *request, size_t request_len,
                     uint8_t **response, size_t *response_len) {
    if (!response || !response_len) return SAFEVOTE_ARGUMENT;
    *response = NULL;
    *response_len = 0;
    if (!request && request_len) return SAFEVOTE_ARGUMENT;
    if (pthread_once(&once, initialize) != 0 || !ready) return SAFEVOTE_RUNTIME;
    if (!pthread_getspecific(attached)) {
        if (pthread_setspecific(attached, &thread_marker) != 0) return SAFEVOTE_RUNTIME;
        lean_initialize_thread();
    }
    if (request_len > safevote_lean_limit_v1(0)) return SAFEVOTE_TOO_LARGE;

    lean_object *bytes = lean_alloc_sarray(1, request_len, request_len);
    if (request_len) memcpy(lean_sarray_cptr(bytes), request, request_len);
    lean_object *json = run(bytes);  /* consumes bytes */
    size_t len = lean_string_size(json) - 1;
    uint8_t *copy = malloc(len);
    if (!copy) {
        lean_dec_ref(json);
        return SAFEVOTE_ALLOCATION;
    }
    memcpy(copy, lean_string_cstr(json), len);
    lean_dec_ref(json);
    *response = copy;
    *response_len = len;
    return SAFEVOTE_RESPONSE;
}

int safevote_eval_v1(const uint8_t *request, size_t request_len,
                     uint8_t **response, size_t *response_len) {
    return call_lean(safevote_lean_eval_v1, request, request_len, response, response_len);
}

int safevote_seal_v1(const uint8_t *request, size_t request_len,
                     uint8_t **response, size_t *response_len) {
    return call_lean(safevote_lean_seal_v1, request, request_len, response, response_len);
}

void safevote_free_v1(uint8_t *response) {
    free(response);
}
