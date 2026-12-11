/* Disposable, synthetic native probes only. In a private copy
   of Profile/Crypto.c, redirect lean_nat_powmod here. This translation unit
   calls the original runtime. Never print a base, exponent or result. */
#include <lean/lean.h>
#include <stdio.h>
#include <stdlib.h>

extern lean_object *lp_safevote_SafeVote_Profile_p;
extern lean_object *lp_safevote_SafeVote_Profile_q;
extern lean_object *lp_safevote_SafeVote_Profile_g;

static _Noreturn void unexpected(void) {
    fputs("unexpected ordinary power\n", stderr);
    fflush(stderr);
    _Exit(86);
}

lean_object *sv_checked_public_power(lean_object *a, lean_object *e, lean_object *m) {
    static enum { INVERSE, SETUP, MEMBERSHIP, DONE } next = INVERSE;
    static lean_object *key;
    lean_object *p = lp_safevote_SafeVote_Profile_p;
    lean_object *q = lp_safevote_SafeVote_Profile_q;
    lean_object *g = lp_safevote_SafeVote_Profile_g;
    if (!p || !q || !g || !lean_nat_dec_eq(m, p)) unexpected();

    switch (next) {
        case INVERSE: {
            /* Int4096 initializes its public inverse even without a ballot. */
            lean_object *inverse = lean_nat_sub(q, lean_box(1));
            int ok = lean_nat_dec_eq(a, g) && lean_nat_dec_eq(e, inverse);
            lean_dec(inverse);
            if (!ok) unexpected();
            next = SETUP;
            fputs("ordinary inverse\n", stderr);
            return lean_nat_powmod(a, e, m);
        }
        case SETUP:
            if (!lean_nat_dec_eq(a, g) || !lean_nat_dec_eq(e, lean_box(7))) unexpected();
            key = lean_nat_powmod(a, e, m);
            lean_inc(key);
            next = MEMBERSHIP;
            fputs("ordinary fixture key\n", stderr);
            return key;
        case MEMBERSHIP:
            if (!lean_nat_dec_eq(a, key) || !lean_nat_dec_eq(e, q)) unexpected();
            lean_dec(key);
            key = NULL;
            next = DONE;
            fputs("ordinary membership\n", stderr);
            return lean_nat_powmod(a, e, m);
        case DONE:
            unexpected();
    }
    unexpected();
}

/* Public replay of the wider part. Observe only the group power count,
   including the startup inverse and fixture key, and leave evaluation to GMP. */
lean_object *sv_verifier_power(lean_object *a, lean_object *e, lean_object *m) {
    if (!lp_safevote_SafeVote_Profile_p || !lean_nat_dec_eq(m, lp_safevote_SafeVote_Profile_p))
        unexpected();
    fputc('P', stderr);
    return lean_nat_powmod(a, e, m);
}

/* Relabel calls in the generated callers, not in the scalar definitions.
   This records only the public operation schedule of the synthetic fixtures.
   Borrowed arguments go straight through to the mixed link's HACL* adapter. */
extern lean_object *lp_safevote_SafeVote_Profile_Scalar256_power(lean_object *, lean_object *);
extern lean_object *lp_safevote_SafeVote_Profile_Scalar256_powerProduct(
    lean_object *, lean_object *, lean_object *, lean_object *);

lean_object *sv_draw_alpha(lean_object *a, lean_object *x) {
    fputc('A', stderr);
    return lp_safevote_SafeVote_Profile_Scalar256_power(a, x);
}

lean_object *sv_draw_beta(lean_object *a, lean_object *x, lean_object *b, lean_object *y) {
    fputc('B', stderr);
    return lp_safevote_SafeVote_Profile_Scalar256_powerProduct(a, x, b, y);
}

lean_object *sv_branch_commitment(lean_object *a, lean_object *x, lean_object *b, lean_object *y) {
    fputc('C', stderr);
    return lp_safevote_SafeVote_Profile_Scalar256_powerProduct(a, x, b, y);
}
