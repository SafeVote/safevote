/* Linked only into a disposable, separate probe. The wrapper under test and
   the ordinary Lean runtime both consume borrowed Nat operands. */
#include <lean/lean.h>
#include <string.h>

extern lean_object *lp_safevote_SafeVote_Profile_p;
#ifdef SV_HACL_SCALARS_ONLY
/* Native probes link the fixed-width callbacks directly. Leave the Lean
   runtime power routine untouched so it can serve as the reference. */
#define EDGE_POWER lp_safevote_SafeVote_Profile_Scalar256_power
#define EDGE_PRODUCT lp_safevote_SafeVote_Profile_Scalar256_powerProduct
#define REFERENCE_POWER lean_nat_powmod
#else
#define EDGE_POWER __wrap_lp_safevote_SafeVote_Profile_Scalar256_power
#define EDGE_PRODUCT __wrap_lp_safevote_SafeVote_Profile_Scalar256_powerProduct
#define REFERENCE_POWER __real_lean_nat_powmod
extern lean_object *__real_lean_nat_powmod(lean_object *, lean_object *, lean_object *);

#ifdef SV_HACL_PUBLIC_PRODUCT
#include "Hacl_GenericField32.h"

extern lean_object *__wrap_lp_safevote_SafeVote_Profile_PublicProof_publicProduct(
    lean_object *, lean_object *, lean_object *, lean_object *);

/* Only the disposable format2 probe interposes on this conversion. Numerical
   agreement alone would also pass if every call took the ordinary fallback. */
static unsigned public_conversions;
extern void __real_Hacl_GenericField32_from_field(
    Hacl_Bignum_MontArithmetic_bn_mont_ctx_u32 *, uint32_t *, uint32_t *);
void __wrap_Hacl_GenericField32_from_field(
    Hacl_Bignum_MontArithmetic_bn_mont_ctx_u32 *ctx, uint32_t *x, uint32_t *out) {
    public_conversions++;
    __real_Hacl_GenericField32_from_field(ctx, x, out);
}

int hacl_public_edge(unsigned i) {
    lean_object *p = lp_safevote_SafeVote_Profile_p;
    lean_object *limit = lean_nat_shiftl(lean_box(1), lean_box(256));
    lean_object *a = lean_box(3), *b = lean_box(5);
    lean_object *v = lean_box(7), *c = lean_box(11);
    switch (i) {
        case 0: a = b = v = c = lean_box(0); break;
        case 1: a = lean_box(0); break;
        case 2: b = lean_box(0); break;
        case 3: v = lean_box(0); break;
        case 4: c = lean_box(0); break;
        case 5:
            a = lean_nat_sub(p, lean_box(1));
            b = lean_nat_sub(p, lean_box(2));
            break;
        case 6:
            v = lean_uint32_to_nat(UINT32_MAX);
            c = lean_nat_shiftl(lean_box(1), lean_box(32));
            break;
        case 7:
            v = lean_nat_shiftl(lean_box(1), lean_box(255));
            c = lean_nat_sub(limit, lean_box(1));
            break;
        case 8:
            v = lean_nat_sub(limit, lean_box(1));
            c = lean_nat_sub(limit, lean_box(189)); /* q */
            break;
        case 9: lean_inc(p); a = p; break;
        case 10: lean_inc(p); b = p; break;
        case 11: a = lean_nat_shiftl(lean_box(1), lean_box(4096)); break;
        case 12: b = lean_nat_add(p, lean_box(1)); break;
        case 13: lean_inc(limit); v = limit; break;
        case 14: lean_inc(limit); c = limit; break;
        case 15:
            v = lean_nat_add(limit, lean_box(1));
            c = lean_nat_add(limit, lean_box(2));
            break;
        default: {
            if (i >= 24) { lean_dec(limit); return -1; }
            /* At each limb offset, the paired two-bit digits visit all 16
               joint table indices. Distinct bases expose transposition. */
            lean_object *x = lean_uint32_to_nat(0xffaa5500);
            lean_object *y = lean_uint32_to_nat(0xe4e4e4e4);
            v = lean_nat_shiftl(x, lean_box(32 * (i - 16)));
            c = lean_nat_shiftl(y, lean_box(32 * (i - 16)));
            lean_dec(x);
            lean_dec(y);
            break;
        }
    }
    public_conversions = 0;
    lean_object *actual = __wrap_lp_safevote_SafeVote_Profile_PublicProof_publicProduct(a, b, v, c);
    lean_object *left = __real_lean_nat_powmod(a, v, p);
    lean_object *right = __real_lean_nat_powmod(b, c, p);
    lean_object *wide = lean_nat_mul(left, right);
    lean_object *expected = lean_nat_mod(wide, p);
    int equal = lean_nat_dec_eq(expected, actual);
    lean_dec(expected);
    lean_dec(wide);
    lean_dec(left);
    lean_dec(right);
    lean_dec(actual);
    lean_dec(a);
    lean_dec(b);
    lean_dec(v);
    lean_dec(c);
    lean_dec(limit);
    /* -1 signals a numerical failure. Otherwise return the observed path. */
    return equal ? (int)public_conversions : -1;
}
#endif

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

#endif

extern lean_object *EDGE_POWER(lean_object *, lean_object *);
extern lean_object *EDGE_PRODUCT(lean_object *, lean_object *, lean_object *, lean_object *);

static lean_object *byte_operand(const uint8_t *input, unsigned width) {
    lean_object *bytes = lean_alloc_sarray(1, width, width);
    memcpy(lean_sarray_cptr(bytes), input, width);
    return bytes;
}

/* Build the reference exponent one byte at a time, outside both hooks. */
static lean_object *reference_power(lean_object *a, const uint8_t *input, unsigned width) {
    lean_object *e = lean_box(0);
    for (unsigned j = 0; j < width; ++j) {
        lean_object *hi = lean_nat_mul(e, lean_box(256));
        lean_dec(e);
        e = lean_nat_add(hi, lean_box(input[j]));
        lean_dec(hi);
    }
    lean_object *expected = REFERENCE_POWER(a, e, lp_safevote_SafeVote_Profile_p);
    lean_dec(e);
    return expected;
}

static int product_edge(unsigned i) {
    lean_object *p = lp_safevote_SafeVote_Profile_p;
    lean_object *a = lean_box(3), *b = lean_box(5);
    unsigned nx = 32, ny = 32;
    uint8_t x[33] = {0}, y[33] = {0};
    switch (i) {
        case 0: break; /* both exponents zero */
        case 1:
        case 2:
            x[31] = i - 1; /* the two possible marks, same nonce */
            y[0] = 0x80;
            y[31] = 7;
            break;
        case 3:
            memset(x, 0xff, 32);
            memset(y, 0xff, 32);
            a = lean_nat_sub(p, lean_box(1));
            b = lean_nat_sub(p, lean_box(1));
            break; /* (p - 1)^2 before reduction */
        case 4:
            x[31] = y[31] = 1;
            a = lean_nat_sub(p, lean_box(1));
            break; /* 5 * (p - 1) */
        case 5:
            a = lean_box(0);
            x[31] = 1;
            break;
        case 6:
            x[27] = 1;
            memset(y + 28, 0xff, 4);
            break; /* 2^32 and 2^32 - 1 */
        case 7:
            memset(x, 0xff, 32);
            x[31] = 0x42; /* q - 1 */
            memset(y, 0xff, 32);
            break;
        case 8: nx = 31; break;
        case 9: nx = 33; break;
        case 10: ny = 31; break;
        case 11: ny = 33; break;
        case 12: lean_inc(p); a = p; break;
        case 13: lean_inc(p); b = p; break;
        default: return 0;
    }
    lean_object *xs = byte_operand(x, nx), *ys = byte_operand(y, ny);
    lean_object *actual = EDGE_PRODUCT(a, xs, b, ys);
    lean_object *left = reference_power(a, x, nx), *right = reference_power(b, y, ny);
    lean_object *wide = lean_nat_mul(left, right);
    lean_object *expected = lean_nat_mod(wide, p);
    int equal = lean_nat_dec_eq(expected, actual)
             && memcmp(lean_sarray_cptr(xs), x, nx) == 0
             && memcmp(lean_sarray_cptr(ys), y, ny) == 0;
    lean_dec(expected);
    lean_dec(wide);
    lean_dec(left);
    lean_dec(right);
    lean_dec(actual);
    lean_dec(xs);
    lean_dec(ys);
    lean_dec(a);
    lean_dec(b);
    return equal;
}

int hacl_bytes_edge(unsigned i) {
    if (i >= 14 + 32) return product_edge(i - (14 + 32));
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
            input[i - 14] = 0x87;
            break;
    }
    lean_object *bytes = byte_operand(input, width);
    lean_object *actual = EDGE_POWER(a, bytes);
    lean_object *expected = reference_power(a, input, width);
    int equal = lean_nat_dec_eq(expected, actual)
             && memcmp(lean_sarray_cptr(bytes), input, width) == 0;
    lean_dec(expected);
    lean_dec(actual);
    lean_dec(bytes);
    lean_dec(a);
    return equal;
}

#ifdef SV_HACL_SCALARS_ONLY
#include <stdio.h>
#include <stdlib.h>

extern lean_object *initialize_safevote_SafeVote_Profile_Crypto(uint8_t builtin);
extern int hacl_thread_edges(void);

/* Use the same byte and product cases as the Wasm probe. Run bad shapes
   separately, so accepting one can never be mistaken for a later trap. */
int main(int argc, char **argv) {
    lean_object *init = initialize_safevote_SafeVote_Profile_Crypto(1);
    lean_io_mark_end_initialization();
    if (lean_io_result_is_error(init)) {
        lean_io_result_show_error(init);
        lean_dec_ref(init);
        return 1;
    }
    lean_dec_ref(init);
    if (argc == 2 && strcmp(argv[1], "--threads") == 0) return hacl_thread_edges();
    if (argc == 2) {
        char *end;
        unsigned long i = strtoul(argv[1], &end, 10);
        if (*end || !((11 <= i && i <= 13) || (54 <= i && i <= 59))) return 2;
        hacl_bytes_edge((unsigned)i);
        fprintf(stderr, "invalid scalar case %lu returned instead of trapping\n", i);
        return 1;
    }
    if (argc != 1) return 2;
    unsigned powers = 0, products = 0;
    for (unsigned i = 0; i < 54; ++i) {
        if (11 <= i && i <= 13) continue;
        if (!hacl_bytes_edge(i)) {
            fprintf(stderr, "scalar case %u differs from Lean or changed an input\n", i);
            return 1;
        }
        if (i < 46) ++powers;
        else ++products;
    }
    printf("%u powers and %u products agree with Lean\n", powers, products);
    return 0;
}
#endif
