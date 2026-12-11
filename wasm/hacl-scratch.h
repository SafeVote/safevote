/* Wasm32 only. Reuse the top 16 KiB below the caller's stack pointer
   with a NEW live array. Do not dereference an expired HACL* object.
   The final draft audit checks the exact placement, bounds and memory.fill. */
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
#else
#define clear_hacl_stack() ((void)0)
#endif
#endif
