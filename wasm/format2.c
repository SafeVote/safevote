#include <lean/lean.h>
#include <string.h>

extern lean_object *initialize_BrowserFormat2(uint8_t builtin);
extern lean_object *sv_format2_cbor(uint32_t, uint32_t, uint32_t, lean_object *);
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
