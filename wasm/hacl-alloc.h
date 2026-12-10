/* Force-include only for the pinned HACL* C files. The context initializer
   uses its limb arrays before returning. Never resume a failed instance. */
#ifndef SAFEVOTE_HACL_ALLOC_H
#define SAFEVOTE_HACL_ALLOC_H
#include <stdlib.h>

static inline void *safevote_hacl_require_allocation(void *p) {
    if (!p) __builtin_trap();
    return p;
}

#define KRML_HOST_CALLOC(n, size) safevote_hacl_require_allocation(calloc((n), (size)))
#define KRML_HOST_MALLOC(size) safevote_hacl_require_allocation(malloc((size)))
#endif
