#include <jni.h>
#include <stdlib.h>
#include "safevote_draft.h"

/* Private JNI methods. SyntheticDraft owns the handle and serializes calls.
   Copy bounded inputs before entering Lean, without pinning Java arrays. */
typedef struct {
    jbyteArray array;
    size_t limit;
    uint8_t *bytes;
    size_t len;
} field;

static void fail(JNIEnv *env, const char *name, const char *message) {
    jclass cls = (*env)->FindClass(env, name);
    if (cls) (*env)->ThrowNew(env, cls, message);
}

static void clear(field *inputs, size_t n) {
    for (size_t i = 0; i < n; ++i) {
        volatile uint8_t *p = inputs[i].bytes;
        if (!p) continue;
        for (size_t j = 0; j < inputs[i].len; ++j) p[j] = 0;
        free(inputs[i].bytes);
    }
}

static int copy(JNIEnv *env, field *inputs, size_t n) {
    for (size_t i = 0; i < n; ++i) {
        field *f = &inputs[i];
        if (!f->array || (f->len = (size_t)(*env)->GetArrayLength(env, f->array)) > f->limit) {
            fail(env, "java/lang/IllegalArgumentException", "draft input");
            return 0;
        }
        if (!f->len) continue;
        f->bytes = malloc(f->len);
        if (!f->bytes) {
            fail(env, "java/lang/OutOfMemoryError", "draft input buffer");
            return 0;
        }
        (*env)->GetByteArrayRegion(env, f->array, 0, (jsize)f->len, (jbyte *)f->bytes);
        if ((*env)->ExceptionCheck(env)) return 0;
    }
    return 1;
}

static jbyteArray reply(JNIEnv *env, int status, uint8_t *out, size_t len) {
    jbyteArray result = NULL;
    if (status == SAFEVOTE_ARGUMENT || status == SAFEVOTE_TOO_LARGE) {
        fail(env, "java/lang/IllegalArgumentException", "draft input");
    } else if (status != SAFEVOTE_RESPONSE || !out || !len || len > INT32_MAX) {
        fail(env, "java/lang/IllegalStateException", "draft ABI failure");
    } else {
        result = (*env)->NewByteArray(env, (jsize)len);
        if (result) (*env)->SetByteArrayRegion(env, result, 0, (jsize)len, (jbyte *)out);
    }
    safevote_free_v1(out);
    return result;
}

#define INPUT(i) fields[i].bytes, fields[i].len
/* Required field counts. A null required array is always an input error. */
enum presentation_op { PRESENT = 5, REFRESH = 6, REISSUE = 7 };
static jbyteArray presentation(JNIEnv *env, enum presentation_op op,
        jbyteArray pin, jbyteArray code, jbyteArray handle,
        jbyteArray credential, jbyteArray evidence, jbyteArray next, jbyteArray replacement) {
    field fields[] = {
        {pin, SAFEVOTE_PIN_BYTES_V1, NULL, 0}, {code, SAFEVOTE_PIN_BYTES_V1, NULL, 0},
        {handle, SAFEVOTE_PIN_BYTES_V1, NULL, 0},
        {credential, SAFEVOTE_DRAFT_MAX_CREDENTIAL_BYTES_V1, NULL, 0},
        {evidence, SAFEVOTE_MAX_DEFINITION_BYTES_V1, NULL, 0},
        {next, SAFEVOTE_MAX_DEFINITION_BYTES_V1, NULL, 0},
        {replacement, SAFEVOTE_DRAFT_MAX_CREDENTIAL_BYTES_V1, NULL, 0}
    };
    const size_t count = (size_t)op;
    if (!copy(env, fields, count)) {
        clear(fields, count);
        return NULL;
    }
    uint8_t *out = NULL;
    size_t len = 0;
    int status;
    if (op == REISSUE)
        status = safevote_draft_reissue_v1(INPUT(0), INPUT(1), INPUT(2), INPUT(3), INPUT(4),
                                           INPUT(5), INPUT(6), &out, &len);
    else if (op == REFRESH)
        status = safevote_draft_refresh_v1(INPUT(0), INPUT(1), INPUT(2), INPUT(3), INPUT(4),
                                           INPUT(5), &out, &len);
    else
        status = safevote_draft_present_v1(INPUT(0), INPUT(1), INPUT(2), INPUT(3), INPUT(4), &out, &len);
    clear(fields, count);
    return reply(env, status, out, len);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SyntheticDraft_presentNative(
        JNIEnv *env, jclass cls, jbyteArray pin, jbyteArray code, jbyteArray handle,
        jbyteArray credential, jbyteArray evidence) {
    (void)cls;
    return presentation(env, PRESENT, pin, code, handle, credential, evidence, NULL, NULL);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SyntheticDraft_refreshNative(
        JNIEnv *env, jclass cls, jbyteArray pin, jbyteArray code, jbyteArray handle,
        jbyteArray credential, jbyteArray evidence, jbyteArray next) {
    (void)cls;
    return presentation(env, REFRESH, pin, code, handle, credential, evidence, next, NULL);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SyntheticDraft_reissueNative(
        JNIEnv *env, jclass cls, jbyteArray pin, jbyteArray code, jbyteArray handle,
        jbyteArray credential, jbyteArray evidence, jbyteArray next, jbyteArray replacement) {
    (void)cls;
    return presentation(env, REISSUE, pin, code, handle, credential, evidence, next, replacement);
}

static jbyteArray start(JNIEnv *env, int selection,
        jbyteArray pin, jbyteArray code, jbyteArray handle,
        jbyteArray credential, jbyteArray seed, jbyteArray choices, jbyteArray evidence,
        jlongArray slot) {
    field fields[] = {
        {pin, SAFEVOTE_PIN_BYTES_V1, NULL, 0}, {code, SAFEVOTE_PIN_BYTES_V1, NULL, 0},
        {handle, SAFEVOTE_PIN_BYTES_V1, NULL, 0},
        {credential, SAFEVOTE_DRAFT_MAX_CREDENTIAL_BYTES_V1, NULL, 0},
        {seed, SAFEVOTE_DRAFT_SEED_BYTES_V1, NULL, 0},
        {choices, SAFEVOTE_DRAFT_MAX_CHOICES_BYTES_V1, NULL, 0},
        {evidence, SAFEVOTE_MAX_DEFINITION_BYTES_V1, NULL, 0}
    };
    if (!copy(env, fields, 7)) {
        clear(fields, 7);
        return NULL;
    }
    safevote_draft_v1 *draft = NULL;
    uint8_t *out = NULL;
    size_t len = 0;
    int status = (selection ? safevote_draft_select_v1 : safevote_draft_begin_v1)(
        INPUT(0), INPUT(1), INPUT(2), INPUT(3),
        INPUT(4), INPUT(5), INPUT(6), &draft, &out, &len);
    clear(fields, 7);
    if (draft) {
        /* Publish the handle before copying a private review into the JVM.
           If publication fails, there is no unclaimed Java review to clear.
           Once installed, withDraft's finally releases the handle even if
           allocating the callback array or running the callback throws. */
        jlong address = (jlong)(intptr_t)draft;
        (*env)->SetLongArrayRegion(env, slot, 0, 1, &address);
        if ((*env)->ExceptionCheck(env)) {
            safevote_draft_free_v1(draft);
            safevote_free_v1(out);
            return NULL;
        }
    }
    return reply(env, status, out, len);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SyntheticDraft_beginNative(
        JNIEnv *env, jobject self, jbyteArray pin, jbyteArray code, jbyteArray handle,
        jbyteArray credential, jbyteArray seed, jbyteArray choices, jbyteArray evidence,
        jlongArray slot) {
    (void)self;
    return start(env, 0, pin, code, handle, credential, seed, choices, evidence, slot);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SyntheticDraft_selectNative(
        JNIEnv *env, jobject self, jbyteArray pin, jbyteArray code, jbyteArray handle,
        jbyteArray credential, jbyteArray seed, jbyteArray selection, jbyteArray evidence,
        jlongArray slot) {
    (void)self;
    return start(env, 1, pin, code, handle, credential, seed, selection, evidence, slot);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SyntheticDraft_finishNative(
        JNIEnv *env, jobject self, jlong ptr, jbyteArray pin, jbyteArray code,
        jbyteArray evidence, jbyteArray signature) {
    (void)self;
    field fields[] = {
        {pin, SAFEVOTE_PIN_BYTES_V1, NULL, 0}, {code, SAFEVOTE_PIN_BYTES_V1, NULL, 0},
        {evidence, SAFEVOTE_MAX_DEFINITION_BYTES_V1, NULL, 0},
        {signature, SAFEVOTE_DRAFT_MAX_SIGNATURE_BYTES_V1, NULL, 0}
    };
    if (!copy(env, fields, 4)) {
        clear(fields, 4);
        return NULL;
    }
    uint8_t *out = NULL;
    size_t len = 0;
    int status = safevote_draft_finish_v1((safevote_draft_v1 *)(intptr_t)ptr,
        INPUT(0), INPUT(1), INPUT(2), INPUT(3), &out, &len);
    clear(fields, 4);
    return reply(env, status, out, len);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SyntheticDraft_cancelNative(
        JNIEnv *env, jobject self, jlong ptr) {
    (void)self;
    uint8_t *out = NULL;
    size_t len = 0;
    int status = safevote_draft_cancel_v1((safevote_draft_v1 *)(intptr_t)ptr, &out, &len);
    return reply(env, status, out, len);
}

JNIEXPORT void JNICALL Java_org_safevote_SyntheticDraft_freeNative(
        JNIEnv *env, jobject self, jlong ptr) {
    (void)env;
    (void)self;
    safevote_draft_free_v1((safevote_draft_v1 *)(intptr_t)ptr);
}
