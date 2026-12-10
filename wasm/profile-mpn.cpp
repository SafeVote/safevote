// Disposable portable profiler only. Redirect calls from mpz.cpp so products
// used internally by long division stay inside its time, counted just once.
#include "runtime/mpn.h"

extern "C" void emit_mpn_event(int id);

namespace lean {
void profile_mul(mpn_digit const *a, size_t na, mpn_digit const *b, size_t nb,
                 mpn_digit *product) {
    emit_mpn_event(6);
    mpn_mul(a, na, b, nb, product);
    emit_mpn_event(7);
}

void profile_div(mpn_digit const *a, size_t na, mpn_digit const *b, size_t nb,
                 mpn_digit *quotient, mpn_digit *remainder) {
    emit_mpn_event(8);
    mpn_div(a, na, b, nb, quotient, remainder);
    emit_mpn_event(9);
}
}
