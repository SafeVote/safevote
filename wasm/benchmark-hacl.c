/* Browser group arithmetic adapter, also used by native tests.
   HACL*'s exponent guarantee does not cover Lean Nats, these conversions,
   the compiler or the Wasm engine. Never accept real ballot inputs here. */
#include <lean/lean.h>
#include "hacl-words.h"
#include "hacl-scratch.h"

#if defined(SV_HACL_SCALARS_ONLY) && (!defined(SAFEVOTE_NATIVE_HACL) || defined(__wasm__))
#error "Scalar-only linking is for native tests"
#endif

extern lean_object *lp_safevote_SafeVote_Profile_p;
extern lean_object *lp_safevote_SafeVote_Profile_q;
#ifdef SAFEVOTE_NATIVE_HACL
#include <pthread.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#define ORDINARY_POWER lean_nat_powmod
#define HACL_POWER sv_hacl_powmod
#else
extern lean_object *__real_lean_nat_powmod(lean_object *, lean_object *, lean_object *);
#define ORDINARY_POWER __real_lean_nat_powmod
#define HACL_POWER __wrap_lean_nat_powmod
#endif

/* Only a disposable, single-threaded native probe reads the live arrays
   after the normal volatile writes. Never inspect an expired stack frame. */
#ifdef SV_HACL_CHECK_CLEANUP
#ifndef SV_HACL_SCALARS_ONLY
#error "Cleanup observations are for the native scalar probe only"
#endif
unsigned observed_clears(void);
static unsigned checked_bytes;
static void check_cleared(const volatile limb *p, unsigned count) {
    for (unsigned i = 0; i < count; ++i)
        if (p[i] != 0) _Exit(87);
    checked_bytes += count * sizeof(limb);
}
#else
#define check_cleared(p, count) ((void)0)
#endif

/* Stick to the public, borrowed Nat API. Each word is little-endian by index. */
static void words(lean_object *x, limb *out, unsigned count) {
    for (unsigned i = 0; i < count; ++i)
        out[i] = limb_of_nat(lean_nat_shiftr(x, lean_box(WORD_BITS * i)));
}

static lean_object *nat(const limb *in) {
    lean_object *x = lean_box(0);
    for (int i = BASE_WORDS - 1; i >= 0; --i) {
        lean_object *hi = lean_nat_shiftl(x, lean_box(WORD_BITS));
        lean_object *lo = nat_of_limb(in[i]);
        lean_dec(x);
        x = lean_nat_add(hi, lo);
        lean_dec(hi);
        lean_dec(lo);
    }
    return x;
}

/* Only the public group modulus survives a call. Wasm drops the context
   with the worker. Native fixture processes release it after Lean exits. */
static mont_context *ctx;
#ifdef SV_HACL_PUBLIC_PRODUCT
#if !defined(__wasm__) || defined(SAFEVOTE_HACL_64) || defined(SAFEVOTE_NATIVE_HACL)
#error "Joint products are for the 32-bit public browser verifier"
#endif
#include <string.h>
#include "Hacl_GenericField32.h"

/* Keep the total Lean operation outside the fast domain. Calling the
   narrower power wrapper here would reject a wide exponent or unreduced base. */
static lean_object *ordinary_product(lean_object *a, lean_object *b,
                                     lean_object *v, lean_object *c, lean_object *p) {
    lean_object *left = ORDINARY_POWER(a, v, p);
    lean_object *right = ORDINARY_POWER(b, c, p);
    lean_object *wide = lean_nat_mul(left, right);
    lean_dec(left);
    lean_dec(right);
    lean_object *result = lean_nat_mod(wide, p);
    lean_dec(wide);
    return result;
}

/* PublicProof.joint on published responses only. Keep the whole scan in
   Montgomery form. The field API owns a separate context for this worker. */
lean_object *__wrap_lp_safevote_SafeVote_Profile_PublicProof_publicProduct(
    lean_object *a, lean_object *b, lean_object *v, lean_object *c) {
    _Static_assert(BASE_WORDS == 128 && EXP_WORDS == 8, "unexpected joint power width");
    lean_object *p = lp_safevote_SafeVote_Profile_p;
    if (!p) __builtin_trap();
    if (!lean_nat_dec_lt(a, p) || !lean_nat_dec_lt(b, p) ||
        lean_unbox(lean_nat_log2(v)) >= 256 || lean_unbox(lean_nat_log2(c)) >= 256)
        return ordinary_product(a, b, v, c, p);

    static mont_context *field;
    if (!field) {
        limb modulus[BASE_WORDS];
        if (lean_unbox(lean_nat_log2(p)) != 4095) __builtin_trap();
        words(p, modulus, BASE_WORDS);
        if (!Hacl_GenericField32_field_modulus_check(BASE_WORDS, modulus)) __builtin_trap();
        field = Hacl_GenericField32_field_init(BASE_WORDS, modulus);
        if (!field) __builtin_trap();
    }
    limb x[EXP_WORDS], y[EXP_WORDS], table[16][BASE_WORDS], acc[BASE_WORDS], tmp[BASE_WORDS];
    words(v, x, EXP_WORDS);
    words(c, y, EXP_WORDS);
    /* Entry 4*i+j is a^i*b^j. Skip index zero (multiplication by one). */
    words(a, tmp, BASE_WORDS);
    Hacl_GenericField32_to_field(field, tmp, table[4]);
    words(b, tmp, BASE_WORDS);
    Hacl_GenericField32_to_field(field, tmp, table[1]);
    for (unsigned k = 1; k <= 4; k += 3) {
        Hacl_GenericField32_sqr(field, table[k], table[2*k]);
        Hacl_GenericField32_mul(field, table[k], table[2*k], table[3*k]);
    }
    for (unsigned i = 4; i <= 12; i += 4)
        for (unsigned j = 1; j <= 3; ++j)
            Hacl_GenericField32_mul(field, table[i], table[j], table[i+j]);

    Hacl_GenericField32_one(field, acc);
    for (int bit = 254; bit >= 0; bit -= 2) {
        Hacl_GenericField32_sqr(field, acc, tmp);
        Hacl_GenericField32_sqr(field, tmp, acc);
        unsigned i = (x[bit / 32] >> (bit % 32)) & 3U;
        unsigned j = (y[bit / 32] >> (bit % 32)) & 3U;
        if (i || j) {
            Hacl_GenericField32_mul(field, acc, table[4*i+j], tmp);
            memcpy(acc, tmp, sizeof(acc));
        }
    }
    Hacl_GenericField32_from_field(field, acc, tmp);
    return nat(tmp);
}
#endif

#ifdef SAFEVOTE_NATIVE_HACL
static pthread_once_t once = PTHREAD_ONCE_INIT;
#ifndef SV_HACL_CLIENT
#ifdef SV_HACL_SCALARS_ONLY
static _Atomic unsigned powers, products;
#else
static _Atomic unsigned calls;
#endif
#endif
static void finish(void) {
    free_context(ctx);
#ifndef SV_HACL_CLIENT
#ifdef SV_HACL_CHECK_CLEANUP
    fprintf(stderr, "Checked %u cleared bytes and %u stack clears\n", checked_bytes, observed_clears());
#endif
#ifdef SV_HACL_SCALARS_ONLY
    fprintf(stderr, "SafeVote scalar calls: power=%u powerProduct=%u\n",
            atomic_load(&powers), atomic_load(&products));
#else
    fprintf(stderr, "HACL* group powers: %u\n", atomic_load(&calls));
#endif
#endif
}
#endif

static void setup(void) {
    lean_object *m = lp_safevote_SafeVote_Profile_p;
    limb modulus[BASE_WORDS];
    if (lean_unbox(lean_nat_log2(m)) != 4095 || !(lean_uint32_of_nat(m) & 1))
        __builtin_trap();
    words(m, modulus, BASE_WORDS);
    ctx = init_context(modulus);
    if (!ctx) __builtin_trap();
#ifdef SAFEVOTE_NATIVE_HACL
    if (atexit(finish) != 0) {
        free_context(ctx);
        __builtin_trap();
    }
#endif
}

/* Clear the adapter's own temporary buffers. This does not erase copies
   in Lean, the arithmetic library, registers or compiler temporaries. */
static void clear_words(volatile limb *p, unsigned count) {
    for (unsigned i = 0; i < count; ++i) p[i] = 0;
}

static lean_object *take_result(limb *base, limb *result) {
    lean_object *value = nat(result);
    clear_words(base, BASE_WORDS);
    clear_words(result, BASE_WORDS);
    check_cleared(base, BASE_WORDS);
    check_cleared(result, BASE_WORDS);
    return value;
}

#if !defined(SAFEVOTE_NATIVE_HACL) || defined(SV_HACL_SCALARS_ONLY)
/* These symbols replace only the generated scalar operations in the native
   fixture. The browser uses the linker wrappers as before. */
#ifdef SV_HACL_SCALARS_ONLY
#define SCALAR_POWER lp_safevote_SafeVote_Profile_Scalar256_power
#define SCALAR_PRODUCT lp_safevote_SafeVote_Profile_Scalar256_powerProduct
#else
#define SCALAR_POWER __wrap_lp_safevote_SafeVote_Profile_Scalar256_power
#define SCALAR_PRODUCT __wrap_lp_safevote_SafeVote_Profile_Scalar256_powerProduct
#endif

/* Validate all public shapes and bases before decoding either exponent. */
static void check_power(lean_object *a, lean_object *bytes) {
    _Static_assert(EXP_WORDS * WORD_BITS == 256, "expected a 256-bit scalar");
    lean_object *p = lp_safevote_SafeVote_Profile_p;
    if (!p || !lean_nat_dec_lt(a, p) || lean_is_scalar(bytes) || !lean_is_sarray(bytes)
        || lean_sarray_elem_size(bytes) != 1 || lean_sarray_size(bytes) != EXP_BYTES)
        __builtin_trap();
}

/* Read every exponent byte exactly once, converting big-endian groups
   of four or eight to least-significant word first. Keep the power in fixed limbs. */
static void power_words(lean_object *a, lean_object *bytes, limb *base, limb *result) {
    limb exponent[EXP_WORDS];
    words(a, base, BASE_WORDS);
    const uint8_t *input = lean_sarray_cptr(bytes);
    for (unsigned i = 0; i < EXP_WORDS; ++i) {
#ifdef SAFEVOTE_HACL_64
        const uint8_t *b = input + 8 * i;
        exponent[EXP_WORDS - 1 - i] = ((limb)b[0] << 56) | ((limb)b[1] << 48)
                                     | ((limb)b[2] << 40) | ((limb)b[3] << 32)
                                     | ((limb)b[4] << 24) | ((limb)b[5] << 16)
                                     | ((limb)b[6] << 8) | (limb)b[7];
#else
        const uint8_t *b = input + 4 * i;
        exponent[EXP_WORDS - 1 - i] = ((limb)b[0] << 24) | ((limb)b[1] << 16)
                                     | ((limb)b[2] << 8) | (limb)b[3];
#endif
    }
    group_power(ctx, base, 256, exponent, result);
    clear_hacl_stack();
    clear_words(exponent, EXP_WORDS);
    check_cleared(exponent, EXP_WORDS);
}

/* All Lean arguments to both power wrappers are borrowed. */
lean_object *safevote_power_bytes(lean_object *a, lean_object *bytes) {
    check_power(a, bytes);
#ifdef SV_HACL_SCALARS_ONLY
    if (pthread_once(&once, setup) != 0) __builtin_trap();
#ifndef SV_HACL_CLIENT
    atomic_fetch_add_explicit(&powers, 1, memory_order_relaxed);
#endif
#else
    if (!ctx) setup();
#endif
    limb base[BASE_WORDS], result[BASE_WORDS];
    power_words(a, bytes, base, result);
    return take_result(base, result);
}

lean_object *SCALAR_POWER(lean_object *a, lean_object *bytes) {
    return safevote_power_bytes(a, bytes);
}

/* Neither factor of the encrypted beta term becomes a Lean Nat. HACL*
   multiplies the two fixed-width values, then reduces the entire
   product with the same public modulus context. */
lean_object *SCALAR_PRODUCT(
    lean_object *a, lean_object *x, lean_object *b, lean_object *y) {
    check_power(a, x);
    check_power(b, y);
#ifdef SV_HACL_SCALARS_ONLY
    if (pthread_once(&once, setup) != 0) __builtin_trap();
#ifndef SV_HACL_CLIENT
    atomic_fetch_add_explicit(&products, 1, memory_order_relaxed);
#endif
#else
    if (!ctx) setup();
#endif
    limb base[BASE_WORDS], left[BASE_WORDS], right[BASE_WORDS];
    limb wide[2 * BASE_WORDS], result[BASE_WORDS];
    power_words(a, x, base, left);
    power_words(b, y, base, right);
    group_mul(left, right, wide);
    clear_hacl_stack();
    clear_words(left, BASE_WORDS);
    clear_words(right, BASE_WORDS);
    check_cleared(left, BASE_WORDS);
    check_cleared(right, BASE_WORDS);
    group_reduce(ctx, wide, result);
    clear_hacl_stack();
    clear_words(wide, 2 * BASE_WORDS);
    check_cleared(wide, 2 * BASE_WORDS);
    return take_result(base, result);
}
#endif

#ifndef SV_HACL_SCALARS_ONLY
lean_object *HACL_POWER(lean_object *a, lean_object *e, lean_object *m) {
    if (!lp_safevote_SafeVote_Profile_p || !lean_nat_dec_eq(m, lp_safevote_SafeVote_Profile_p))
        return ORDINARY_POWER(a, e, m);
    if (!lean_nat_dec_lt(a, m)) __builtin_trap();
    /* ReadyBase.candidate raises a public hash to (p-1)/q. This one
       3841-bit exponent is outside the scalar domain. Check its exact
       value before converting it. */
    const int wide = lean_unbox(lean_nat_log2(e)) >= 256;
    if (wide) {
        lean_object *q = lp_safevote_SafeVote_Profile_q;
        if (!q || lean_nat_dec_eq(q, lean_box(0))) __builtin_trap();
        lean_object *order = lean_nat_sub(m, lean_box(1));
        lean_object *cofactor = lean_nat_div(order, q);
        const int expected = lean_nat_dec_eq(e, cofactor);
        lean_dec(cofactor);
        lean_dec(order);
        if (!expected) __builtin_trap();
    }
#ifdef SAFEVOTE_NATIVE_HACL
    if (pthread_once(&once, setup) != 0) __builtin_trap();
    atomic_fetch_add_explicit(&calls, 1, memory_order_relaxed);
#else
    if (!ctx) setup();
#endif
    limb base[BASE_WORDS], result[BASE_WORDS];
    words(a, base, BASE_WORDS);
    if (wide) {
        limb public_exponent[BASE_WORDS];
        words(e, public_exponent, BASE_WORDS);
        group_power(ctx, base, 4096, public_exponent, result);
    } else {
        limb exponent[EXP_WORDS];
        words(e, exponent, EXP_WORDS);
        group_power(ctx, base, 256, exponent, result);
        clear_words(exponent, EXP_WORDS);
    }
    return take_result(base, result);
}
#endif
