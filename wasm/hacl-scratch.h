/* On normal return, reuse stack space below the caller's stack pointer
   with a NEW live array. Do not dereference an expired HACL* object.
   On Wasm, the final draft audit checks the exact placement, bounds and memory.fill. */
#ifndef SAFEVOTE_HACL_SCRATCH_H
#define SAFEVOTE_HACL_SCRATCH_H
#ifdef __wasm__
#include <stdint.h>
#include <string.h>

extern unsigned char __stack_low, __stack_high;
__attribute__((noinline)) static void clear_hacl_stack(void) {
    unsigned char scratch[16384];
    uintptr_t address = (uintptr_t)scratch;
    if (address <= (uintptr_t)&__stack_low ||
        address > (uintptr_t)&__stack_high - sizeof(scratch)) __builtin_trap();
    memset(scratch, 0, sizeof(scratch));
    /* The contents must be materialized before the array goes out of scope. */
    __asm__ volatile ("" : : "r"(scratch) : "memory");
}
#elif defined(SV_HACL_SCALARS_ONLY)
/* Native frames have target-specific padding and saved registers. Reuse a
   bounded region after each private operation, never a prior C object. */
#include <string.h>
#ifdef SV_HACL_CHECK_CLEANUP
void observe_hacl_clear(const volatile unsigned char *p, size_t n);
#endif
__attribute__((noinline)) static void clear_hacl_stack(void) {
    unsigned char scratch[16384];
#ifdef SV_HACL_CHECK_CLEANUP
    memset(scratch, 0xa5, sizeof(scratch));
    __asm__ volatile ("" : : "r"(scratch) : "memory");
#endif
    memset(scratch, 0, sizeof(scratch));
    __asm__ volatile ("" : : "r"(scratch) : "memory");
#ifdef SV_HACL_CHECK_CLEANUP
    observe_hacl_clear(scratch, sizeof(scratch));
#endif
}
#else
#define clear_hacl_stack() ((void)0)
#endif
#endif
