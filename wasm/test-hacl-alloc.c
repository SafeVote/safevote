/* Standalone test only. Redirect allocations in the pinned context initializer
   to simulate one failure without exhausting the host or worker. */
#include <stdlib.h>
#include "hacl-words.h"

static unsigned failure, calls;
#ifdef __wasm__
static size_t requested[3];
static void record_size(size_t n) {
    if (calls < 3) requested[calls] = n;
}
#endif
static int fail_now(void) {
    return ++calls == failure;
}

void *probe_calloc(size_t n, size_t size) {
#ifdef __wasm__
    record_size(n * size);
#endif
    return fail_now() ? NULL : calloc(n, size);
}

void *probe_malloc(size_t size) {
#ifdef __wasm__
    record_size(size);
#endif
    return fail_now() ? NULL : malloc(size);
}

unsigned allocations(void) { return calls; }

int probe(unsigned fail) {
    failure = fail;
    limb m[BASE_WORDS] = {17}, a[BASE_WORDS] = {3}, e[EXP_WORDS] = {5}, out[BASE_WORDS];
    mont_context *ctx = init_context(m);
    if (!ctx || calls != 3) return 1;
    group_power(ctx, a, 256, e, out);
#ifdef __wasm__
    limb wide[2 * BASE_WORDS], reduced[BASE_WORDS];
    group_mul(out, out, wide);
    group_reduce(ctx, wide, reduced);
    if (reduced[0] != 8) return 4; /* 5² mod 17 */
    /* Private 32-bit Montgomery context, including its two retained arrays.
       These are requested payload sizes, excluding malloc metadata. */
    if (calls != 3 || requested[0] != 512 || requested[1] != 512 || requested[2] != 16) return 4;
#endif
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

/* Only the instrumented Wasm link can arm a fault within a kernel. Record the
   reached site in probe-owned memory before raising the synchronous trap. */
#ifdef SV_HACL_INTERRUPT_PROBE
static unsigned armed_site;
static volatile unsigned reached_site;
const volatile unsigned *probe_site_address(void) { return &reached_site; }
void safevote_probe_interrupt(unsigned site) {
    if (armed_site == site) {
        reached_site = site;
        __builtin_trap();
    }
}
#endif

/* Public fixture only. Keep inputs out of the range the JS probe observes.
   Call each primitive without cleanup as a positive control for stack writes. */
void scratch(unsigned op) {
    static limb m[BASE_WORDS] = {17}, a[BASE_WORDS] = {3}, e[EXP_WORDS] = {5};
    static limb out[BASE_WORDS], wide[2 * BASE_WORDS];
    static mont_context *context;
    /* Fault cases run the same kernel, then trap before the adapter's wipe. */
    const int interrupt = op >= 9 && op <= 11;
#ifdef SV_HACL_INTERRUPT_PROBE
    armed_site = op >= 17 && op <= 19 ? op - 16 : 0;
    if (armed_site) op = armed_site;
#endif
    switch (interrupt ? op - 8 : op) {
    case 0: context = init_context(m); break;
    case 1: group_power(context, a, 256, e, out); break;
    case 2: group_mul(out, out, wide); break;
    case 3: group_reduce(context, wide, out); break;
    case 4: clear_hacl_stack(); break;
    case 5: free_context(context); break;
    default: __builtin_trap();
    }
    if (interrupt) __builtin_trap();
}
#endif
