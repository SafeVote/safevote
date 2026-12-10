/* Only linked into the disposable developer build. The regular worker
   rejects this import. No operand, result or address leaves this wrapper. */
#include <lean/lean.h>
__attribute__((import_module("safevote_profile"), import_name("event")))
extern void profile_event(int event);

#ifdef SAFEVOTE_PROFILE_HACL
extern lean_object *profile_hacl_powmod(lean_object *, lean_object *, lean_object *);
#else
extern lean_object *__real_lean_nat_powmod(lean_object *, lean_object *, lean_object *);
#endif
lean_object *__wrap_lean_nat_powmod(lean_object *a, lean_object *e, lean_object *m) {
    profile_event(0);
#ifdef SAFEVOTE_PROFILE_HACL
    lean_object *r = profile_hacl_powmod(a, e, m);
#else
    lean_object *r = __real_lean_nat_powmod(a, e, m);
#endif
    profile_event(1);
    return r;
}

extern lean_object *__real_lp_safevote_SafeVote_Box_fromTrust(lean_object *);
lean_object *__wrap_lp_safevote_SafeVote_Box_fromTrust(lean_object *input) {
    profile_event(2);
    lean_object *r = __real_lp_safevote_SafeVote_Box_fromTrust(input);
    profile_event(3);
    return r;
}

/* Joint products use multiplications directly, bypassing lean_nat_powmod. */
extern lean_object *__real_lp_safevote_SafeVote_Box_PublicProof_joint(
    lean_object *, lean_object *, lean_object *);
lean_object *__wrap_lp_safevote_SafeVote_Box_PublicProof_joint(
    lean_object *a, lean_object *b, lean_object *response) {
    profile_event(4);
    lean_object *r = __real_lp_safevote_SafeVote_Box_PublicProof_joint(a, b, response);
    profile_event(5);
    return r;
}

void emit_mpn_event(int id) { profile_event(id); }

/* Public membership uses the fixed exponent directly on the portable path. */
extern lean_object *__real_lp_safevote_SafeVote_Box_PublicProof_subgroupPower(lean_object *);
lean_object *__wrap_lp_safevote_SafeVote_Box_PublicProof_subgroupPower(lean_object *a) {
    profile_event(10);
    lean_object *r = __real_lp_safevote_SafeVote_Box_PublicProof_subgroupPower(a);
    profile_event(11);
    return r;
}

#ifdef SAFEVOTE_PROFILE_FIXED
extern lean_object *lp_safevote___private_SafeVote_Box_Joint_0__SafeVote_Box_PublicProof_fastMul(
    lean_object *, lean_object *);
lean_object *profile_fixed_mul(lean_object *a, lean_object *b) {
    profile_event(13);
    lean_object *r = lp_safevote___private_SafeVote_Box_Joint_0__SafeVote_Box_PublicProof_fastMul(a, b);
    profile_event(14);
    return r;
}
#endif

/* The generated Lean Bool result is an unboxed byte. Pass the opaque
   arguments through unchanged, including the per-ballot election table. */
extern uint8_t __real_lp_safevote_SafeVote_Box_PublicProof_Comb_checkWith(
    lean_object *, lean_object *, lean_object *, lean_object *);
uint8_t __wrap_lp_safevote_SafeVote_Box_PublicProof_Comb_checkWith(
    lean_object *pin, lean_object *key, lean_object *table, lean_object *ballot) {
    profile_event(15);
    uint8_t r = __real_lp_safevote_SafeVote_Box_PublicProof_Comb_checkWith(pin, key, table, ballot);
    profile_event(16);
    return r;
}

extern lean_object *__real_lp_safevote_SafeVote_Box_PublicProof_Comb_keyTable(lean_object *);
lean_object *__wrap_lp_safevote_SafeVote_Box_PublicProof_Comb_keyTable(lean_object *key) {
    profile_event(17);
    lean_object *r = __real_lp_safevote_SafeVote_Box_PublicProof_Comb_keyTable(key);
    profile_event(18);
    return r;
}
