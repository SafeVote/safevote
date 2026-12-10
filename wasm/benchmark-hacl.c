/* Disposable native and WASI experiment, only linked with the synthetic benchmark.
   HACL*'s exponent guarantee does not cover Lean Nats, these conversions,
   the compiler or the Wasm engine. Never accept real ballot inputs here. */
#include <lean/lean.h>
#include "hacl-words.h"

extern lean_object *lp_safevote_SafeVote_Profile_p;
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
#ifdef SAFEVOTE_PROFILE_HACL
__attribute__((import_module("safevote_profile"), import_name("event")))
extern void profile_event(int);
#define HACL_POWER profile_hacl_powmod
#else
#define HACL_POWER __wrap_lean_nat_powmod
#endif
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
#ifdef SAFEVOTE_NATIVE_HACL
static pthread_once_t once = PTHREAD_ONCE_INIT;
static _Atomic unsigned calls;
static void finish(void) {
    free_context(ctx);
    fprintf(stderr, "HACL* group powers: %u\n", atomic_load(&calls));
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
    if (atexit(finish) != 0) __builtin_trap();
#endif
}

/* Clear the adapter's own temporary buffers. This does not erase copies
   in Lean, the arithmetic library, registers or compiler temporaries. */
static void clear_words(volatile limb *p, unsigned count) {
    for (unsigned i = 0; i < count; ++i) p[i] = 0;
}

lean_object *HACL_POWER(lean_object *a, lean_object *e, lean_object *m) {
    if (!lp_safevote_SafeVote_Profile_p || !lean_nat_dec_eq(m, lp_safevote_SafeVote_Profile_p))
        return ORDINARY_POWER(a, e, m);
    /* Fail the benchmark on an unexpected group input, never truncate. */
    if (!lean_nat_dec_lt(a, m) || lean_unbox(lean_nat_log2(e)) >= 256)
        __builtin_trap();
#ifdef SAFEVOTE_NATIVE_HACL
    if (pthread_once(&once, setup) != 0) __builtin_trap();
    atomic_fetch_add_explicit(&calls, 1, memory_order_relaxed);
#else
    if (!ctx) setup();
#endif
    limb base[BASE_WORDS], exponent[EXP_WORDS], result[BASE_WORDS];
    words(a, base, BASE_WORDS);
    words(e, exponent, EXP_WORDS);
    group_power(ctx, base, 256, exponent, result);
#ifdef SAFEVOTE_PROFILE_HACL
    profile_event(12);
#endif
    lean_object *value = nat(result);
    clear_words(base, BASE_WORDS);
    clear_words(exponent, EXP_WORDS);
    clear_words(result, BASE_WORDS);
    return value;
}
