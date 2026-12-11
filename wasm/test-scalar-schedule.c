/* Test-only Wasm link. Observe inter-object calls from the compiler's
   unmodified ScalarMul.o. A scalar is the raw 32-byte Lean ByteArray.
   Test inputs are public. No ballot or live draft enters this reactor. */
#include <lean/lean.h>
#include <string.h>

extern lean_object *lp_safevote_SafeVote_Profile_Scalar256_mul(lean_object *, lean_object *);
extern lean_object *__real_lp_safevote___private_SafeVote_Profile_ScalarAdd_0__SafeVote_Profile_Scalar256_addBytes(
    lean_object *, lean_object *);
extern lean_object *__real_lp_safevote___private_SafeVote_Profile_Scalar256_0__SafeVote_Profile_Scalar256_selected(
    uint8_t, lean_object *, lean_object *);

static uint8_t x[32], y[32], expected[32], result[32];
static unsigned active, round_index, phase;
static const uint8_t zero[32];

/* Outside the measured call, pass through initialization unchanged. */
static void require(int condition) {
    if (!condition) __builtin_trap();
}

static int matches(lean_object *value, const uint8_t *bytes) {
    return lean_sarray_size(value) == 32 && memcmp(lean_sarray_cptr(value), bytes, 32) == 0;
}

lean_object *__wrap_lp_safevote___private_SafeVote_Profile_ScalarAdd_0__SafeVote_Profile_Scalar256_addBytes(
        lean_object *a, lean_object *b) {
    if (active) {
        require(round_index < 256);
        if (phase == 0) {
            require(matches(a, result) && matches(b, result));
            phase = 1;
        } else {
            require(phase == 2 && matches(a, result) && matches(b, expected));
            ++round_index;
            phase = 0;
        }
    }
    lean_object *sum =
        __real_lp_safevote___private_SafeVote_Profile_ScalarAdd_0__SafeVote_Profile_Scalar256_addBytes(a, b);
    if (active) {
        require(lean_sarray_size(sum) == 32);
        memcpy(result, lean_sarray_cptr(sum), 32);
    }
    return sum;
}

lean_object *__wrap_lp_safevote___private_SafeVote_Profile_Scalar256_0__SafeVote_Profile_Scalar256_selected(
        uint8_t bit, lean_object *a, lean_object *b) {
    if (active) {
        require(round_index < 256 && phase == 1);
        require(bit == ((y[round_index / 8] >> (7 - round_index % 8)) & 1));
        require(matches(a, x) && matches(b, zero));
        memcpy(expected, bit ? x : zero, 32);
        phase = 2;
    }
    lean_object *chosen =
        __real_lp_safevote___private_SafeVote_Profile_Scalar256_0__SafeVote_Profile_Scalar256_selected(bit, a, b);
    if (active) require(matches(chosen, expected));
    return chosen;
}

static lean_object *operand(const uint8_t *bytes) {
    lean_object *value = lean_alloc_sarray(1, 32, 32);
    memcpy(lean_sarray_cptr(value), bytes, 32);
    return value;
}

/* Inputs are generated here so every call satisfies Lean's scalar bounds.
   The final two controls deliberately contradict the expected scan. */
uint8_t *scalar_schedule(unsigned index) {
    require(index < 262);
    memset(x, 0xff, 32);
    x[31] = 66; /* q - 1 */
    memset(y, 0, 32);
    if (index < 256) y[index / 8] = 128u >> (index % 8);
    if (index == 257) memcpy(y, x, 32);
    if (index == 258) memset(y, 0xaa, 32);
    if (index == 259) {
        memset(x, 0, 32);
        memset(y, 0x55, 32);
    }
    lean_object *left = operand(x), *right = operand(y);
    memset(result, 0, 32);
    round_index = phase = 0;
    if (index == 260) y[0] = 128;
    if (index == 261) y[31] = 1;
    active = 1;
    lean_object *product = lp_safevote_SafeVote_Profile_Scalar256_mul(left, right);
    active = 0;
    require(round_index == 256 && phase == 0 && matches(product, result));
    lean_dec(product);
    return result;
}
