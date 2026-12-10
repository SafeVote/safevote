#include <lean/lean.h>
#include <string.h>

/* The vector harness sends one UTF-8 request at a time. Only for tests. */
extern lean_object *initialize_BrowserCbor(uint8_t builtin);
extern lean_object *sv_cbor_line(lean_object *input);
extern lean_object *sv_log_line(lean_object *input);
extern void vir_set_io_initializing(uint8_t);

static int initialized;
static lean_object *answer;

int start(void) {
    if (!initialized) {
        lean_object *result = initialize_BrowserCbor(1);
        initialized = lean_io_result_is_ok(result) ? 1 : -1;
        lean_dec(result);
        vir_set_io_initializing(0);
    }
    return initialized == 1;
}

/* The browser borrows the result until the next call. */
static const char *line(const uint8_t *raw, size_t length, lean_object *(*reply)(lean_object *)) {
    if (initialized != 1 || (!raw && length)) __builtin_trap();
    if (answer) lean_dec(answer);
    lean_object *input = lean_alloc_sarray(1, length, length);
    if (length) memcpy(lean_sarray_cptr(input), raw, length);
    answer = reply(input);
    return lean_string_cstr(answer);
}

const char *cbor_line(const uint8_t *raw, size_t length) {
    return line(raw, length, sv_cbor_line);
}

const char *log_line(const uint8_t *raw, size_t length) {
    return line(raw, length, sv_log_line);
}
