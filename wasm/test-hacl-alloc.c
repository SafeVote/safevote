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
