/* Both paths use 256-bit scalars and a separate public cofactor.
   Only the disposable native test may select 64-bit limbs. */
#ifndef SAFEVOTE_HACL_WORDS_H
#define SAFEVOTE_HACL_WORDS_H
#ifdef SAFEVOTE_HACL_64
#if defined(__wasm__)
#error "The Wasm experiment uses the 32-bit API"
#endif
#include "Hacl_Bignum4096.h"
typedef uint64_t limb;
typedef Hacl_Bignum_MontArithmetic_bn_mont_ctx_u64 mont_context;
#define limb_of_nat lean_uint64_of_nat_mk
#define nat_of_limb lean_uint64_to_nat
#define init_context Hacl_Bignum4096_mont_ctx_init
#define free_context Hacl_Bignum4096_mont_ctx_free
#define group_power Hacl_Bignum4096_mod_exp_consttime_precomp
#define group_mul Hacl_Bignum4096_mul
#define group_reduce Hacl_Bignum4096_mod_precomp
#else
#include "Hacl_Bignum4096_32.h"
typedef uint32_t limb;
typedef Hacl_Bignum_MontArithmetic_bn_mont_ctx_u32 mont_context;
#define limb_of_nat lean_uint32_of_nat_mk
#define nat_of_limb lean_uint32_to_nat
#define init_context Hacl_Bignum4096_32_mont_ctx_init
#define free_context Hacl_Bignum4096_32_mont_ctx_free
#define group_power Hacl_Bignum4096_32_mod_exp_consttime_precomp
#define group_mul Hacl_Bignum4096_32_mul
#define group_reduce Hacl_Bignum4096_32_mod_precomp
#endif
enum {
    WORD_BITS = 8 * sizeof(limb), BASE_WORDS = 4096 / WORD_BITS,
    EXP_BYTES = 32, EXP_WORDS = EXP_BYTES / sizeof(limb)
};
#endif
