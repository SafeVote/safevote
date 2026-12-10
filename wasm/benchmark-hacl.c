/* Disposable WASI experiment, only linked with the synthetic benchmark.
   HACL*'s exponent guarantee does not cover Lean Nats, these conversions,
   the compiler or the Wasm engine. Never accept real ballot inputs here. */
#include <lean/lean.h>
#include "Hacl_Bignum4096_32.h"

extern lean_object *lp_safevote_SafeVote_Profile_p;
extern lean_object *__real_lean_nat_powmod(lean_object *, lean_object *, lean_object *);
#ifdef SAFEVOTE_PROFILE_HACL
__attribute__((import_module("safevote_profile"), import_name("event")))
extern void profile_event(int);
#define HACL_POWER profile_hacl_powmod
#else
#define HACL_POWER __wrap_lean_nat_powmod
#endif

/* Stick to the public, borrowed Nat API. Each word is little-endian by index. */
static void words(lean_object *x, uint32_t *out, unsigned count) {
    for (unsigned i = 0; i < count; ++i)
        out[i] = lean_uint32_of_nat_mk(lean_nat_shiftr(x, lean_box(32 * i)));
}

static lean_object *nat(const uint32_t *in) {
    lean_object *x = lean_box(0);
    for (int i = 127; i >= 0; --i) {
        lean_object *hi = lean_nat_shiftl(x, lean_box(32));
        lean_object *lo = lean_uint32_to_nat(in[i]);
        lean_dec(x);
        x = lean_nat_add(hi, lo);
        lean_dec(hi);
        lean_dec(lo);
    }
    return x;
}

/* The benchmark worker owns one module instance for one job. Its context holds
   only the public group modulus. RSA and interpolation still use Lean. */
lean_object *HACL_POWER(lean_object *a, lean_object *e, lean_object *m) {
    static Hacl_Bignum_MontArithmetic_bn_mont_ctx_u32 *ctx;
    if (!lp_safevote_SafeVote_Profile_p || !lean_nat_dec_eq(m, lp_safevote_SafeVote_Profile_p))
        return __real_lean_nat_powmod(a, e, m);
    /* Fail the benchmark on an unexpected group input, never truncate. */
    if (!lean_nat_dec_lt(a, m) || lean_unbox(lean_nat_log2(e)) >= 256)
        __builtin_trap();
    if (!ctx) {
        uint32_t modulus[128];
        if (lean_unbox(lean_nat_log2(m)) != 4095 || !(lean_uint32_of_nat(m) & 1))
            __builtin_trap();
        words(m, modulus, 128);
        ctx = Hacl_Bignum4096_32_mont_ctx_init(modulus);
        if (!ctx) __builtin_trap();
    }
    uint32_t base[128], exponent[8], result[128];
    words(a, base, 128);
    words(e, exponent, 8);
    Hacl_Bignum4096_32_mod_exp_consttime_precomp(ctx, base, 256, exponent, result);
#ifdef SAFEVOTE_PROFILE_HACL
    profile_event(12);
#endif
    return nat(result);
}
