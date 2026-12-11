/* Linked only into a disposable, separate probe. The wrapper under test and
   the ordinary Lean runtime both consume borrowed Nat operands. */
#include <lean/lean.h>
#include <string.h>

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
        case 9:
        case 10: {
            /* Only the public readiness cofactor may exceed 256 bits.
               Base 3 distinguishes its full value from a truncated exponent. */
            lean_object *q = lean_nat_sub(limit, lean_box(189));
            lean_object *cofactor = lean_nat_div(a, q); /* a = p - 1 */
            lean_dec(q);
            lean_dec(a);
            a = lean_box(3);
            if (i == 8) {
                e = cofactor;
            } else {
                e = i == 9 ? lean_nat_sub(cofactor, lean_box(1))
                           : lean_nat_add(cofactor, lean_box(1));
                lean_dec(cofactor);
            }
            break;
        }
        case 11:
            lean_dec(a);
            lean_inc(p);
            a = p;
            e = lean_box(1);
            break;
        case 12:
            lean_inc(limit);
            e = limit;
            break;
        default: {
            /* Exercise every word at its actual offset. Cubing a sparse
               base tests result reconstruction too. Use base 3 for exponent
               probes since (p - 1)^e would only observe the parity of e. */
            if (i >= 13 + 128 + 8) {
                lean_dec(a);
                lean_dec(limit);
                return 0;
            }
            lean_dec(a);
            unsigned j = i - 13;
            if (j < 128) {
                a = lean_nat_shiftl(lean_box(0x13579bdf), lean_box(32 * j));
                e = lean_box(3);
            } else {
                lean_object *word = lean_uint32_to_nat(0x80000001u);
                a = lean_box(3);
                e = lean_nat_shiftl(word, lean_box(32 * (j - 128)));
                lean_dec(word);
            }
            break;
        }
    }
    lean_object *actual = lean_nat_powmod(a, e, m);
    lean_object *expected = __real_lean_nat_powmod(a, e, m);
    int equal = lean_nat_dec_eq(expected, actual);
    lean_dec(expected);
    lean_dec(actual);
    lean_dec(a);
    lean_dec(e);
    lean_dec(limit);
    return equal;
}

extern lean_object *__wrap_lp_safevote_SafeVote_Profile_Scalar256_power(lean_object *, lean_object *);

/* Direct byte path, independent of the Nat hook. Build the reference
   exponent one byte at a time with ordinary Lean arithmetic in this probe. */
int hacl_bytes_edge(unsigned i) {
    lean_object *p = lp_safevote_SafeVote_Profile_p;
    lean_object *a = lean_box(3);
    unsigned width = 32;
    uint8_t input[33] = {0};
    switch (i) {
        case 0: a = lean_box(0); break; /* 0^0 */
        case 1: break; /* 3^0 */
        case 2: input[31] = 1; break;
        case 3: memset(input + 28, 0xff, 4); break; /* 2^32 - 1 */
        case 4: input[27] = 1; break; /* 2^32 */
        case 5: input[0] = 0x80; break; /* 2^255 */
        case 6:
        case 7:
        case 8:
            memset(input, 0xff, 31);
            input[31] = 0x42 + (i - 6); /* q - 1, q, q + 1 */
            break;
        case 9: memset(input, 0xff, 32); break;
        case 10:
            a = lean_nat_sub(p, lean_box(1));
            input[31] = 3;
            break;
        case 11: width = 31; break;
        case 12: width = 33; break;
        case 13: lean_inc(p); a = p; break;
        default:
            if (i >= 14 + 32) return 0;
            input[i - 14] = 0x87;
            break;
    }
    lean_object *bytes = lean_alloc_sarray(1, width, width);
    memcpy(lean_sarray_cptr(bytes), input, width);
    lean_object *actual = __wrap_lp_safevote_SafeVote_Profile_Scalar256_power(a, bytes);
    lean_object *e = lean_box(0);
    for (unsigned j = 0; j < width; ++j) {
        lean_object *hi = lean_nat_mul(e, lean_box(256));
        lean_dec(e);
        e = lean_nat_add(hi, lean_box(input[j]));
        lean_dec(hi);
    }
    lean_object *expected = __real_lean_nat_powmod(a, e, p);
    int equal = lean_nat_dec_eq(expected, actual)
             && memcmp(lean_sarray_cptr(bytes), input, width) == 0;
    lean_dec(expected);
    lean_dec(actual);
    lean_dec(e);
    lean_dec(bytes);
    lean_dec(a);
    return equal;
}
