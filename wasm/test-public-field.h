/* Test-only Wasm link interposition. The JS checker reads the actual shared
   linear memory before and after each call. No operands leave the process. */
#include <stddef.h>
typedef Hacl_Bignum_MontArithmetic_bn_mont_ctx_u32 field_ctx;
_Static_assert(sizeof(field_ctx) == 16 && offsetof(field_ctx, len) == 0 &&
               offsetof(field_ctx, n) == 4 && offsetof(field_ctx, mu) == 8 &&
               offsetof(field_ctx, r2) == 12, "unsupported Wasm32 context layout");

#define FIELD_IMPORT(name) __attribute__((import_module("field_probe"), import_name(name)))
FIELD_IMPORT("modulus") void field_check_modulus(uint32_t len, uint32_t *n);
FIELD_IMPORT("init") void field_init_observed(uint32_t len, uint32_t *n, field_ctx *ctx);
FIELD_IMPORT("before") void field_before(int op, field_ctx *ctx, uint32_t *a, uint32_t *b, uint32_t *out);
FIELD_IMPORT("after") void field_after(void);

static field_ctx *observed;
static unsigned public_conversions;
extern field_ctx *__real_Hacl_GenericField32_field_init(uint32_t, uint32_t *);
field_ctx *__wrap_Hacl_GenericField32_field_init(uint32_t len, uint32_t *n) {
    field_check_modulus(len, n);
    field_ctx *ctx = __real_Hacl_GenericField32_field_init(len, n);
    field_init_observed(len, n, ctx);
    observed = ctx;
    return ctx;
}

#define UNARY(name, op) \
    extern void __real_Hacl_GenericField32_##name(field_ctx *, uint32_t *, uint32_t *); \
    void __wrap_Hacl_GenericField32_##name(field_ctx *ctx, uint32_t *a, uint32_t *out) { \
        field_before(op, ctx, a, NULL, out); \
        __real_Hacl_GenericField32_##name(ctx, a, out); \
        field_after(); \
    }
UNARY(to_field, 0)
UNARY(sqr, 3)

extern void __real_Hacl_GenericField32_one(field_ctx *, uint32_t *);
void __wrap_Hacl_GenericField32_one(field_ctx *ctx, uint32_t *out) {
    field_before(1, ctx, NULL, NULL, out);
    __real_Hacl_GenericField32_one(ctx, out);
    field_after();
}

extern void __real_Hacl_GenericField32_mul(field_ctx *, uint32_t *, uint32_t *, uint32_t *);
void __wrap_Hacl_GenericField32_mul(field_ctx *ctx, uint32_t *a, uint32_t *b, uint32_t *out) {
    field_before(2, ctx, a, b, out);
    __real_Hacl_GenericField32_mul(ctx, a, b, out);
    field_after();
}

extern void __real_Hacl_GenericField32_from_field(field_ctx *, uint32_t *, uint32_t *);
void __wrap_Hacl_GenericField32_from_field(field_ctx *ctx, uint32_t *a, uint32_t *out) {
    field_before(4, ctx, a, NULL, out);
    __real_Hacl_GenericField32_from_field(ctx, a, out);
    field_after();
    public_conversions++;
}

/* The host must reject each deliberate bad operand before sqr executes. */
void hacl_public_invalid(unsigned which) {
    uint32_t a[128] = {0}, out[128];
    if (!observed) __builtin_trap();
    if (which == 0) __wrap_Hacl_GenericField32_sqr(observed, a, a + 1);
    else if (which == 1) __wrap_Hacl_GenericField32_sqr(observed, observed->n, out);
    else if (which == 2) {
        field_ctx copy = *observed;
        __wrap_Hacl_GenericField32_sqr(&copy, a, out);
    } else if (which == 3) {
        memcpy(a, observed->n, sizeof(a));
        __wrap_Hacl_GenericField32_sqr(observed, a, out);
    } else if (which == 4) {
        __wrap_Hacl_GenericField32_field_init(127, a);
    } else __builtin_trap();
}
