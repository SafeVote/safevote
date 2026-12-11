/* Observe storage only while it is still live. Compile this copy of the
   bridge with test-only observers and use the real Lean runtime and ABI. */
#include <assert.h>
#include <lean/lean.h>
#include <pthread.h>
#include <stdlib.h>
#include <string.h>

static void *allocation;
static size_t allocation_size;
static int reject_allocation;
static lean_object *private_bytes[5];

static void check_zero(const uint8_t *data, size_t n) {
    for (size_t i = 0; i < n; ++i) assert(data[i] == 0);
}

static void *observe_malloc(size_t n) {
    assert(!allocation);
    if (reject_allocation) return NULL;
    allocation = malloc(n);
    assert(allocation);
    allocation_size = n;
    return memset(allocation, 0xa5, n);
}

static void observe_free(void *p) {
    if (!p) return;
    assert(p == allocation);
    check_zero(p, allocation_size);
    allocation = NULL;
    free(p);
}

static void observe_dec(lean_object *o) {
    for (size_t i = 0; i < 5; ++i) {
        if (private_bytes[i] == o) {
            assert(lean_is_exclusive(o));
            check_zero(lean_sarray_cptr(o), lean_sarray_size(o));
            private_bytes[i] = NULL;
        }
    }
    lean_dec_ref(o);
}

#define malloc observe_malloc
#define free observe_free
#define lean_dec_ref observe_dec
#include "../native/safevote.c"
#undef lean_dec_ref
#undef free
#undef malloc

static const uint8_t sample[] = { 0xaa, 0, 1, 0xff };

/* The Lean entry point consumes one reference to each input, including
   on refusal. Return a binary reply borrowed by the bridge from the pair. */
static lean_obj_res review(lean_obj_arg pin, lean_obj_arg code, lean_obj_arg handle,
                           lean_obj_arg credential, lean_obj_arg seed, lean_obj_arg choices,
                           lean_obj_arg history) {
    private_bytes[0] = handle;
    private_bytes[1] = credential;
    private_bytes[2] = seed;
    private_bytes[3] = choices;
    for (size_t i = 0; i < 4; ++i) {
        assert(!lean_is_exclusive(private_bytes[i]));
        assert(lean_sarray_cptr(private_bytes[i])[0] == 0xaa);
        lean_dec_ref(private_bytes[i]);
    }
    lean_dec_ref(pin);
    lean_dec_ref(code);
    lean_dec_ref(history);
    lean_object *pair = lean_alloc_ctor(0, 2, 0);
    private_bytes[4] = draft_bytes(sample, sizeof sample);
    lean_ctor_set(pair, 0, private_bytes[4]);
    lean_ctor_set(pair, 1, lean_box(0));
    return pair;
}

static void check_review(int fail) {
    const uint8_t field[32] = { 0xaa };
    uint8_t *bytes;
    size_t len;
    safevote_draft_v1 *token;
    reject_allocation = fail;
    int rc = draft_prepare(review, field, 32, field, 32, field, 32, sample, sizeof sample,
                           field, 32, sample, sizeof sample, NULL, 0, &token, &bytes, &len);
    reject_allocation = 0;
    assert(!token);
    for (size_t i = 0; i < 5; ++i) assert(!private_bytes[i]);
    if (fail) {
        assert(rc == SAFEVOTE_ALLOCATION && !bytes && !len);
    } else {
        assert(rc == SAFEVOTE_RESPONSE && len == sizeof sample);
        assert((uintptr_t)bytes % _Alignof(max_align_t) == 0);
        assert(!memcmp(bytes, sample, len));
        safevote_free_v1(bytes);
    }
    assert(!allocation && field[0] == 0xaa && sample[0] == 0xaa);
}

int main(void) {
    assert(attach() == SAFEVOTE_RESPONSE);
    check_review(0);
    check_review(1);

    /* The other owner must see its original bytes, even when shared
       across threads. No observer reads memory after the final release. */
    for (int mt = 0; mt <= 1; ++mt) {
        lean_object *shared = private_input(sample, sizeof sample);
        if (mt) lean_mark_mt(shared);
        release_private_bytes(shared);
        assert(!memcmp(lean_sarray_cptr(shared), sample, sizeof sample));
        lean_dec_ref(shared);
    }

    uint8_t *bytes;
    size_t len;
    assert(copy_reply(lean_mk_string("public"), &bytes, &len) == SAFEVOTE_RESPONSE);
    assert(len == 6 && !memcmp(bytes, "public", len));
    assert((uintptr_t)bytes % _Alignof(max_align_t) == 0);
    safevote_free_v1(bytes);
    assert(!allocation && !allocate_reply(SIZE_MAX));
    safevote_free_v1(NULL);

    safevote_draft_v1 *draft = observe_malloc(sizeof *draft);
    draft->token = lean_mk_string("opaque");
    safevote_draft_free_v1(draft);
    assert(!allocation);
    return 0;
}
