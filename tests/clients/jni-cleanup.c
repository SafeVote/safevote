/* Test-only translation unit. Observe only this JNI bridge's private input
   allocations, on the thread that calls the serial Kotlin probe. */
#include <jni.h>
#include <stdint.h>
#include <stdlib.h>

static _Thread_local struct {
    void *data;
    size_t size;
} copies[7];
static _Thread_local int allocated, released, fail_at;

static void *observe_malloc(size_t n) {
    if (allocated >= 7 || !n) _Exit(86);
    if (allocated + 1 == fail_at) {
        fail_at = 0;
        return NULL;
    }
    void *p = malloc(n);
    if (!p) _Exit(86);
    copies[allocated].data = p;
    copies[allocated++].size = n;
    return p;
}

static void observe_free(void *ptr) {
    /* Check the full original extent immediately before its real free. */
    if (released >= allocated || copies[released].data != ptr) _Exit(86);
    const volatile uint8_t *p = ptr;
    for (size_t i = 0; i < copies[released].size; ++i)
        if (p[i]) _Exit(87);
    copies[released++].data = NULL;
    free(ptr);
}

#define malloc observe_malloc
#define free observe_free
#include "safevote_draft_jni.c"
#undef free
#undef malloc

/* A missing free, unexpected allocation or skipped injection must fail too. */
JNIEXPORT void JNICALL Java_JniCleanupKt_boundary(
        JNIEnv *env, jclass cls, jint expected, jint next_failure) {
    (void)env;
    (void)cls;
    if (allocated != expected || released != expected || fail_at) _Exit(86);
    allocated = released = 0;
    fail_at = next_failure;
}
