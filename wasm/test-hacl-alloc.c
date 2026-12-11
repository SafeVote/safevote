/* Standalone test only. Redirect allocations in the pinned context initializer
   to simulate one failure without exhausting the host or worker. */
#include <stdlib.h>
#include "hacl-words.h"

static unsigned failure, calls;
static int fail_now(void) {
    return ++calls == failure;
}

void *probe_calloc(size_t n, size_t size) {
    return fail_now() ? NULL : calloc(n, size);
}

void *probe_malloc(size_t size) {
    return fail_now() ? NULL : malloc(size);
}

unsigned allocations(void) { return calls; }

int probe(unsigned fail) {
    failure = fail;
    limb m[BASE_WORDS] = {17}, a[BASE_WORDS] = {3}, e[EXP_WORDS] = {5}, out[BASE_WORDS];
    mont_context *ctx = init_context(m);
    if (!ctx || calls != 3) return 1;
    group_power(ctx, a, 256, e, out);
    free_context(ctx);
    if (out[0] != 5) return 2;
    for (unsigned i = 1; i < BASE_WORDS; ++i) if (out[i]) return 3;
    return 0;
}

#ifndef __wasm__
int main(int argc, char **argv) {
    if (argc != 2) return 4;
    return probe((unsigned)atoi(argv[1]));
}
#endif

#ifdef __wasm__
#include "hacl-scratch.h"
#include "Hacl_GenericField32.h"

/* The public joint kernel initializes its own Montgomery context. It has
   two limb allocations and one context allocation, independently of the
   ordinary power context. Verify 3² mod 17 on the successful path. */
int probe_field(unsigned fail) {
    failure = fail;
    limb m[BASE_WORDS] = {17}, a[BASE_WORDS] = {3};
    limb x[BASE_WORDS], squared[BASE_WORDS], out[BASE_WORDS];
    mont_context *ctx = Hacl_GenericField32_field_init(BASE_WORDS, m);
    if (!ctx || calls != 3) return 1;
    Hacl_GenericField32_to_field(ctx, a, x);
    Hacl_GenericField32_sqr(ctx, x, squared);
    Hacl_GenericField32_from_field(ctx, squared, out);
    Hacl_GenericField32_field_free(ctx);
    if (out[0] != 9) return 2;
    for (unsigned i = 1; i < BASE_WORDS; ++i) if (out[i]) return 3;
    return 0;
}

/* Public fixture only. Keep inputs out of the range the JS probe observes.
   Call each primitive without cleanup as a positive control for stack writes. */
void scratch(unsigned op) {
    static limb m[BASE_WORDS] = {17}, a[BASE_WORDS] = {3}, e[EXP_WORDS] = {5};
    static limb out[BASE_WORDS], wide[2 * BASE_WORDS];
    static mont_context *context;
    switch (op) {
    case 0: context = init_context(m); break;
    case 1: group_power(context, a, 256, e, out); break;
    case 2: group_mul(out, out, wide); break;
    case 3: group_reduce(context, wide, out); break;
    case 4: clear_hacl_stack(); break;
    case 5: free_context(context); break;
    default: __builtin_trap();
    }
}
#endif
