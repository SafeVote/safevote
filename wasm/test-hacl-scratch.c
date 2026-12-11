/* Serial native probe. Redirect only the fixed-width module's calls to
   Karatsuba. Record integer bounds while its 4*n-word work arrays are live.
   The only bytes inspected later belong to the new, live clearing frame. */
#include <stdint.h>
#include <stdlib.h>
#include "hacl-words.h"
#include "internal/Hacl_Bignum.h"

#ifdef SAFEVOTE_HACL_64
#define MUL Hacl_Bignum_Karatsuba_bn_karatsuba_mul_uint64
#define SQR Hacl_Bignum_Karatsuba_bn_karatsuba_sqr_uint64
#else
#define MUL Hacl_Bignum_Karatsuba_bn_karatsuba_mul_uint32
#define SQR Hacl_Bignum_Karatsuba_bn_karatsuba_sqr_uint32
#endif

static uintptr_t low = UINTPTR_MAX, high;
static unsigned clears;

static void track(limb *tmp, uint32_t n) {
    if (n != BASE_WORDS) _Exit(88);
    uintptr_t start = (uintptr_t)tmp, end = start + 4 * n * sizeof(limb);
    if (start < low) low = start;
    if (end > high) high = end;
}

void observe_mul(uint32_t n, limb *a, limb *b, limb *tmp, limb *out) {
    track(tmp, n);
    MUL(n, a, b, tmp, out);
}

void observe_sqr(uint32_t n, limb *a, limb *tmp, limb *out) {
    track(tmp, n);
    SQR(n, a, tmp, out);
}

void observe_hacl_clear(const volatile unsigned char *p, size_t n) {
    if (!high || low < (uintptr_t)p || high > (uintptr_t)p + n) _Exit(88);
    for (size_t i = 0; i < n; ++i)
        if (p[i]) _Exit(89);
    low = UINTPTR_MAX;
    high = 0;
    ++clears;
}

unsigned observed_clears(void) { return clears; }
