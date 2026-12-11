/* Intercept only the bridge's malloc/free in this disposable executable.
   The actual Lean operations and Swift Data deallocator remain in use. */
#include <lean/lean.h>
#include <pthread.h>
#include <stdlib.h>
#include <string.h>
#include "swift-cleanup.h"

static struct {
    void *ptr;
    size_t size;
} allocations[3]; /* handle, review, optional finish or cancellation */
static size_t count, fail_at;
static int watching;

static void *watch_malloc(size_t n) {
    if (!watching) return malloc(n);
    if (count >= 3) _Exit(86);
    if (count + 1 == fail_at) {
        fail_at = 0;
        return NULL;
    }
    void *p = malloc(n);
    if (!p) _Exit(86);
    allocations[count].ptr = p;
    allocations[count++].size = n;
    return p;
}

static void watch_free(void *p) {
    if (watching && p) {
        for (size_t i = 0; i < count; ++i) {
            if (allocations[i].ptr != p) continue;
            const volatile unsigned char *bytes = p;
            for (size_t j = 0; j < allocations[i].size; ++j)
                if (bytes[j]) _Exit(87);
            allocations[i].ptr = NULL;
            break;
        }
    }
    free(p);
}

#define malloc watch_malloc
#define free watch_free
#include "safevote.c"
#undef free
#undef malloc

void watch_draft(size_t failure) {
    if (watching) _Exit(86);
    watching = 1;
    count = 0;
    fail_at = failure;
}

void check_retained_review(const void *data, size_t length) {
    if (count < 2 || allocations[0].ptr || allocations[0].size != sizeof(safevote_draft_v1))
        _Exit(86);
    const union reply_header *header = allocations[1].ptr;
    if (!header || data != header + 1 || allocations[1].size != sizeof(*header) + length)
        _Exit(86);
}

void check_released(size_t expected) {
    if (!watching || fail_at || count != expected) _Exit(86);
    for (size_t i = 0; i < count; ++i)
        if (allocations[i].ptr) _Exit(86);
    watching = 0;
}
