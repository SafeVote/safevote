/* Diagnostic timing only. No election data cross this boundary. */
#define _POSIX_C_SOURCE 200809L
#include <lean/lean.h>
#include <stdint.h>
#include <stdlib.h>
#include <time.h>

lean_obj_res sv_recount_cpu_nanos(void) {
    struct timespec now;
    if (clock_gettime(CLOCK_PROCESS_CPUTIME_ID, &now) != 0)
        abort();
    return lean_uint64_to_nat((uint64_t) now.tv_sec * UINT64_C(1000000000) + now.tv_nsec);
}
