#include <jni.h>
#include <stdlib.h>
#include "safevote.h"

static jbyteArray fail(JNIEnv *env, const char *type, const char *message) {
    jclass cls = (*env)->FindClass(env, type);
    if (cls) (*env)->ThrowNew(env, cls, message);
    return NULL;
}

static jbyteArray call(JNIEnv *env, jbyteArray request,
                       int (*operation)(const uint8_t *, size_t, uint8_t **, size_t *)) {
    if (!request) return fail(env, "java/lang/NullPointerException", "request");
    jsize size = (*env)->GetArrayLength(env, request);
    if (size > SAFEVOTE_MAX_REQUEST_BYTES_V1)
        return fail(env, "java/lang/IllegalArgumentException", "request-limit");

    // Copy before entering Lean so the JVM can move or collect its arrays.
    uint8_t *input = size ? malloc((size_t)size) : NULL;
    if (size && !input) return fail(env, "java/lang/OutOfMemoryError", "request buffer");
    if (size) (*env)->GetByteArrayRegion(env, request, 0, size, (jbyte *)input);
    if ((*env)->ExceptionCheck(env)) {
        free(input);
        return NULL;
    }

    uint8_t *output = NULL;
    size_t output_len = 0;
    int status = operation(input, (size_t)size, &output, &output_len);
    free(input);
    if (status) return fail(env, "java/lang/IllegalStateException", "SafeVote ABI failure");
    if (output_len > INT32_MAX) {
        safevote_free_v1(output);
        return fail(env, "java/lang/IllegalStateException", "response size");
    }
    jbyteArray result = (*env)->NewByteArray(env, (jsize)output_len);
    if (result) (*env)->SetByteArrayRegion(env, result, 0, (jsize)output_len, (jbyte *)output);
    safevote_free_v1(output);
    return result;
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_evaluate(
        JNIEnv *env, jclass cls, jbyteArray request) {
    (void)cls;
    return call(env, request, safevote_eval_v1);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_seal(
        JNIEnv *env, jclass cls, jbyteArray request) {
    (void)cls;
    return call(env, request, safevote_seal_v1);
}
