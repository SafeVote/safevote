#include <lean/lean.h>
#include <string.h>

/* This interface is for a single worker. The generated Lean functions consume
   their arguments and return owned objects. JS borrows the UTF-8 bytes until
   the next call. No Lean object crosses the JavaScript boundary. */
extern lean_object *sv_stream_start(lean_object *pin, uint8_t ticket);
extern lean_object *sv_stream_feed(lean_object *state, lean_object *input);
extern uint8_t sv_stream_failed(lean_object *state);
extern lean_object *sv_stream_finish(lean_object *state);
extern lean_object *sv_seal(lean_object *input);
extern lean_object *safevote_lean_check_body_v1(lean_object *input);
extern lean_object *safevote_lean_challenge_v1(lean_object *input);
extern lean_object *initialize_BrowserRecount(uint8_t builtin);
extern lean_object *initialize_BrowserSeal(uint8_t builtin);
extern void vir_set_io_initializing(uint8_t);

static int initialized;
static lean_object *answer;
static lean_object *reader;

static int succeeded(lean_object *result) {
    int ok = lean_io_result_is_ok(result);
    lean_dec(result);
    return ok;
}

int start(void) {
    if (!initialized) {
        initialized = succeeded(initialize_BrowserRecount(1)) &&
                      succeeded(initialize_BrowserSeal(1)) ? 1 : -1;
        vir_set_io_initializing(0);
    }
    return initialized == 1;
}

static void clear_answer(void) {
    if (answer) {
        lean_dec(answer);
        answer = NULL;
    }
}

static lean_object *copy_input(const uint8_t *raw, size_t length) {
    if (initialized != 1 || (!raw && length)) __builtin_trap();
    clear_answer();
    lean_object *input = lean_alloc_sarray(1, length, length);
    if (length) memcpy(lean_sarray_cptr(input), raw, length);
    return input;
}

const char *stream_finish(void) {
    if (!reader) __builtin_trap();
    clear_answer();
    answer = sv_stream_finish(reader);
    reader = NULL;
    return lean_string_cstr(answer);
}

static const char *advance(lean_object *next) {
    reader = next;
    lean_inc(reader); /* sv_stream_failed consumes one reference. */
    return sv_stream_failed(reader) ? stream_finish() : NULL;
}

const char *stream_start(const char *pin, int ticket) {
    if (initialized != 1 || !pin || (ticket != 0 && ticket != 1)) __builtin_trap();
    clear_answer();
    if (reader) lean_dec(reader);
    return advance(sv_stream_start(lean_mk_string(pin), (uint8_t)ticket));
}

const char *stream_feed(const uint8_t *raw, size_t length) {
    if (!reader) __builtin_trap();
    if (length > 65536) {
        lean_dec(reader);
        reader = NULL;
        return "{\"error\":\"request-limit\",\"ok\":false,\"version\":1}";
    }
    return advance(sv_stream_feed(reader, copy_input(raw, length)));
}

const char *seal(const uint8_t *raw, size_t length) {
    answer = sv_seal(copy_input(raw, length));
    return lean_string_cstr(answer);
}

const char *check_body(const uint8_t *raw, size_t length) {
    if (length > 1048576) return "{\"error\":\"request-limit\",\"ok\":false,\"version\":1}";
    answer = safevote_lean_check_body_v1(copy_input(raw, length));
    return lean_string_cstr(answer);
}

const char *challenge(const uint8_t *raw, size_t length) {
    if (length > 1048576) return "{\"error\":\"request-limit\",\"ok\":false,\"version\":1}";
    answer = safevote_lean_challenge_v1(copy_input(raw, length));
    return lean_string_cstr(answer);
}
