#include <lean/lean.h>
#include <stdint.h>
#include <string.h>

/* A single test-only draft per worker. The pinned Lean compiler erases
   BaseIO's world argument and returns the owned value directly. No key,
   Lean pointer or resumable session handle crosses the worker boundary. */
extern lean_object *initialize_BrowserDraft(uint8_t builtin);
extern void vir_set_io_initializing(uint8_t);
extern lean_object *safevote_lean_draft_present_v1(
    lean_object *, lean_object *, lean_object *, lean_object *, lean_object *);
extern lean_object *safevote_lean_draft_refresh_v1(
    lean_object *, lean_object *, lean_object *, lean_object *, lean_object *, lean_object *);
extern lean_object *safevote_lean_draft_reissue_v1(
    lean_object *, lean_object *, lean_object *, lean_object *, lean_object *, lean_object *, lean_object *);
extern lean_object *safevote_lean_draft_begin_v1(
    lean_object *, lean_object *, lean_object *, lean_object *, lean_object *, lean_object *, lean_object *);
extern lean_object *safevote_lean_draft_select_v1(
    lean_object *, lean_object *, lean_object *, lean_object *, lean_object *, lean_object *, lean_object *);
extern lean_object *safevote_lean_draft_finish_v1(
    lean_object *, lean_object *, lean_object *, lean_object *, lean_object *);
extern lean_object *safevote_lean_draft_challenge_v1(lean_object *, lean_object *, lean_object *);
extern lean_object *safevote_lean_draft_cancel_v1(lean_object *);

static int initialized;
static int used;
static lean_object *token;
static lean_object *answer;

int start(void) {
    if (!initialized) {
        lean_object *result = initialize_BrowserDraft(1);
        initialized = lean_io_result_is_ok(result) ? 1 : -1;
        lean_dec(result);
        vir_set_io_initializing(0);
    }
    return initialized == 1;
}

/* The caller borrows an exact byte range until the next operation. No
   trailing NUL is required. A host error returns NULL with zero length. */
size_t draft_size(void) {
    return answer ? lean_sarray_size(answer) : 0;
}

static void clear_answer(void) {
    if (answer) lean_dec(answer);
    answer = NULL;
}

static lean_object *take(void) {
    clear_answer();
    used = 1;
    lean_object *current = token;
    token = NULL;
    return current;
}

/* Check every caller range before copying any private input. The module
   is capped at 256 MiB. The subtraction avoids a wrapping end address. */
static int valid(const uint8_t *p, size_t n) {
    size_t bytes = __builtin_wasm_memory_size(0) * 65536u;
    return p && (uintptr_t)p < bytes && n <= bytes - (uintptr_t)p;
}

static lean_object *copy(const uint8_t *p, size_t n) {
    lean_object *bytes = lean_alloc_sarray(1, n, n);
    memcpy(lean_sarray_cptr(bytes), p, n);
    return bytes;
}

/* Presentation, refresh and review each consume a fresh reactor. None can
   replace a live session, including on malformed or refused requests. */
static int open_once(const uint8_t *pin, size_t np, const uint8_t *code, size_t nc,
                     const uint8_t *handle, size_t nh, const uint8_t *credential, size_t nk,
                     const uint8_t *evidence, size_t ne) {
    int fresh = !used;
    lean_object *previous = take();
    if (previous) lean_dec(previous);
    return fresh && initialized == 1 && np == 32 && nc == 32 && nh == 32 &&
        nk <= 1024 * 1024 && ne <= 16 * 1024 * 1024 &&
        valid(pin, np) && valid(code, nc) && valid(handle, nh) &&
        valid(credential, nk) && valid(evidence, ne);
}

const uint8_t *draft_present(const uint8_t *pin, size_t np, const uint8_t *code, size_t nc,
                             const uint8_t *handle, size_t nh, const uint8_t *credential, size_t nk,
                             const uint8_t *evidence, size_t ne) {
    if (!open_once(pin, np, code, nc, handle, nh, credential, nk, evidence, ne)) return NULL;
    answer = safevote_lean_draft_present_v1(copy(pin, np), copy(code, nc), copy(handle, nh),
                                           copy(credential, nk), copy(evidence, ne));
    return lean_sarray_cptr(answer);
}

const uint8_t *draft_refresh(const uint8_t *pin, size_t np, const uint8_t *code, size_t nc,
                             const uint8_t *handle, size_t nh, const uint8_t *credential, size_t nk,
                             const uint8_t *evidence, size_t ne, const uint8_t *next, size_t nn) {
    if (!open_once(pin, np, code, nc, handle, nh, credential, nk, evidence, ne) ||
        nn > 16 * 1024 * 1024 || !valid(next, nn)) return NULL;
    answer = safevote_lean_draft_refresh_v1(copy(pin, np), copy(code, nc), copy(handle, nh),
                                           copy(credential, nk), copy(evidence, ne), copy(next, nn));
    return lean_sarray_cptr(answer);
}

const uint8_t *draft_reissue(const uint8_t *pin, size_t np, const uint8_t *code, size_t nc,
                             const uint8_t *handle, size_t nh, const uint8_t *credential, size_t nk,
                             const uint8_t *evidence, size_t ne, const uint8_t *next, size_t nn,
                             const uint8_t *replacement, size_t nr) {
    if (!open_once(pin, np, code, nc, handle, nh, credential, nk, evidence, ne) ||
        nn > 16 * 1024 * 1024 || !valid(next, nn) ||
        nr > 1024 * 1024 || !valid(replacement, nr)) return NULL;
    answer = safevote_lean_draft_reissue_v1(copy(pin, np), copy(code, nc), copy(handle, nh),
        copy(credential, nk), copy(evidence, ne), copy(next, nn), copy(replacement, nr));
    return lean_sarray_cptr(answer);
}

typedef lean_object *(*prepare_fn)(lean_object *, lean_object *, lean_object *, lean_object *,
                                   lean_object *, lean_object *, lean_object *);

static const uint8_t *prepare(prepare_fn operation,
                           const uint8_t *pin, size_t np, const uint8_t *code, size_t nc,
                           const uint8_t *handle, size_t nh, const uint8_t *credential, size_t nk,
                           const uint8_t *seed, size_t ns, const uint8_t *choices, size_t nm,
                           const uint8_t *evidence, size_t ne) {
    if (!open_once(pin, np, code, nc, handle, nh, credential, nk, evidence, ne) ||
        ns != 32 || nm > 160 * 1024 || !valid(seed, ns) || !valid(choices, nm)) return NULL;

    lean_object *pair = operation(
        copy(pin, np), copy(code, nc), copy(handle, nh), copy(credential, nk),
        copy(seed, ns), copy(choices, nm), copy(evidence, ne));
    answer = lean_ctor_get(pair, 0);
    lean_inc(answer);
    lean_object *option = lean_ctor_get(pair, 1);
    if (!lean_is_scalar(option)) {
        token = lean_ctor_get(option, 0);
        lean_inc(token);
    }
    lean_dec(pair);
    return lean_sarray_cptr(answer);
}

const uint8_t *draft_begin(const uint8_t *pin, size_t np, const uint8_t *code, size_t nc,
                           const uint8_t *handle, size_t nh, const uint8_t *credential, size_t nk,
                           const uint8_t *seed, size_t ns, const uint8_t *choices, size_t nm,
                           const uint8_t *evidence, size_t ne) {
    return prepare(safevote_lean_draft_begin_v1, pin, np, code, nc, handle, nh, credential, nk,
                   seed, ns, choices, nm, evidence, ne);
}

const uint8_t *draft_select(const uint8_t *pin, size_t np, const uint8_t *code, size_t nc,
                           const uint8_t *handle, size_t nh, const uint8_t *credential, size_t nk,
                           const uint8_t *seed, size_t ns, const uint8_t *choices, size_t nm,
                           const uint8_t *evidence, size_t ne) {
    return prepare(safevote_lean_draft_select_v1, pin, np, code, nc, handle, nh, credential, nk,
                   seed, ns, choices, nm, evidence, ne);
}

const uint8_t *draft_finish(const uint8_t *pin, size_t np, const uint8_t *code, size_t nc,
                            const uint8_t *evidence, size_t ne, const uint8_t *signature, size_t ns) {
    lean_object *current = take();
    if (!current) return NULL;
    if (np != 32 || nc != 32 || ne > 16 * 1024 * 1024 || ns > 3405 ||
        !valid(pin, np) || !valid(code, nc) || !valid(evidence, ne) || !valid(signature, ns)) {
        lean_dec(current);
        return NULL;
    }
    answer = safevote_lean_draft_finish_v1(
        current, copy(pin, np), copy(code, nc), copy(evidence, ne), copy(signature, ns));
    return lean_sarray_cptr(answer);
}

/* The original review was cancelled before starting this recomputation.
   Consume this token even if the supplied commitment is malformed. */
const uint8_t *draft_challenge(const uint8_t *statement, size_t ns, const uint8_t *tracker, size_t nt) {
    lean_object *current = take();
    if (!current) return NULL;
    if (!ns || ns > 1024 * 1024 || nt != 32 || !valid(statement, ns) || !valid(tracker, nt)) {
        lean_dec(current);
        return NULL;
    }
    answer = safevote_lean_draft_challenge_v1(current, copy(statement, ns), copy(tracker, nt));
    return lean_sarray_cptr(answer);
}

const uint8_t *draft_cancel(void) {
    lean_object *current = take();
    if (!current) return NULL;
    answer = safevote_lean_draft_cancel_v1(current);
    return lean_sarray_cptr(answer);
}
