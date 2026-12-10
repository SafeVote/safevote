/* Linked only into a disposable, separate probe. The wrapper under test and
   the ordinary Lean runtime both consume borrowed Nat operands. */
#include <lean/lean.h>

extern lean_object *lp_safevote_SafeVote_Profile_p;
extern lean_object *__real_lean_nat_powmod(lean_object *, lean_object *, lean_object *);

int hacl_edge(unsigned i) {
    lean_object *p = lp_safevote_SafeVote_Profile_p;
    lean_object *m = p;
    lean_object *a = lean_nat_sub(p, lean_box(1));
    lean_object *limit = lean_nat_shiftl(lean_box(1), lean_box(256));
    lean_object *e;
    switch (i) {
        case 0:
        case 1:
        case 2:
            lean_dec(a);
            a = lean_box(i);
            e = i == 2 ? lean_uint32_to_nat(UINT32_MAX) : lean_box(i);
            break;
        case 3: e = lean_nat_shiftl(lean_box(1), lean_box(32)); break;
        case 4: e = lean_nat_shiftl(lean_box(1), lean_box(255)); break;
        case 5: e = lean_nat_sub(limit, lean_box(189)); break; /* q */
        case 6: e = lean_nat_sub(limit, lean_box(1)); break;
        case 7:
            lean_dec(a);
            a = lean_box(15);
            e = lean_box(65537);
            m = lean_box(13); /* Non-group case must retain ordinary semantics. */
            break;
        case 8:
            lean_dec(a);
            lean_inc(p);
            a = p;
            e = lean_box(1);
            break;
        case 9:
            lean_inc(limit);
            e = limit;
            break;
        default: return 0;
    }
    lean_object *expected = __real_lean_nat_powmod(a, e, m);
    lean_object *actual = lean_nat_powmod(a, e, m);
    int equal = lean_nat_dec_eq(expected, actual);
    lean_dec(expected);
    lean_dec(actual);
    lean_dec(a);
    lean_dec(e);
    lean_dec(limit);
    return equal;
}
