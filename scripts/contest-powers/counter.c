/* Redirect only ScalarPower.c's calls to Profile.power. A powerProduct
   contributes two calls. Forward both borrowed operands unchanged. */
#include <lean/lean.h>

extern lean_obj_res lp_safevote_SafeVote_Profile_power(b_lean_obj_arg, b_lean_obj_arg);
static uint64_t calls;

uint64_t sv_power_calls(void) { return calls; }

lean_obj_res sv_count_power(b_lean_obj_arg base, b_lean_obj_arg exponent) {
    ++calls;
    return lp_safevote_SafeVote_Profile_power(base, exponent);
}
