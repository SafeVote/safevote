#include <jni.h>
#include <stdlib.h>
#include "safevote.h"

static jbyteArray fail(JNIEnv *env, const char *type, const char *message) {
    jclass cls = (*env)->FindClass(env, type);
    if (cls) (*env)->ThrowNew(env, cls, message);
    return NULL;
}

static void wipe(uint8_t *bytes, size_t length) {
    volatile uint8_t *private_bytes = bytes;
    for (size_t i = 0; i < length; ++i) private_bytes[i] = 0;
}

// Copy before entering Lean so the JVM can move or collect its arrays.
// An empty array is a valid input, distinct from a failed copy.
static int copy_input(JNIEnv *env, jbyteArray request, jsize limit, uint8_t **bytes, size_t *length) {
    if (!request) {
        fail(env, "java/lang/NullPointerException", "request");
        return 0;
    }
    jsize size = (*env)->GetArrayLength(env, request);
    if (size > limit) {
        fail(env, "java/lang/IllegalArgumentException", "request-limit");
        return 0;
    }
    uint8_t *input = size ? malloc((size_t)size) : NULL;
    if (size && !input) {
        fail(env, "java/lang/OutOfMemoryError", "request buffer");
        return 0;
    }
    if (size) (*env)->GetByteArrayRegion(env, request, 0, size, (jbyte *)input);
    if ((*env)->ExceptionCheck(env)) {
        wipe(input, (size_t)size);
        free(input);
        return 0;
    }
    *bytes = input;
    *length = (size_t)size;
    return 1;
}

static jbyteArray finish(JNIEnv *env, int status, uint8_t *output, size_t output_len) {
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

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_decodeLogEntry(
        JNIEnv *env, jclass cls, jbyteArray entry) {
    (void)cls;
    uint8_t *input, *output = NULL;
    size_t input_len, output_len = 0;
    if (!copy_input(env, entry, SAFEVOTE_MAX_LOG_ENTRY_BYTES_V1, &input, &input_len)) return NULL;
    int status = safevote_decode_log_entry_v1(input, input_len, &output, &output_len);
    free(input);
    return finish(env, status, output, output_len);
}

enum verification {
    VERIFY_RECORDED, VERIFY_EXTENSION, VERIFY_TALLY, VERIFY_OPEN_TALLY, VERIFY_AGREEMENT, VERIFY_AMENDED_AGREEMENT,
    VERIFY_AGREEMENT_REPORT, VERIFY_AMENDED_AGREEMENT_REPORT,
    VERIFY_DEFINITION, VERIFY_AMENDED_BALLOT, VERIFY_ADMISSIONS, VERIFY_OPENING, VERIFY_AMENDED_CANVASS,
    VERIFY_AMENDED_TALLY, VERIFY_DISPOSITION, VERIFY_AMENDED_RECEIPT, VERIFY_RECEIPT_LOOKUP,
    VERIFY_OPEN_RECEIPT, CHECK_PENDING, CHECK_PENDING_PAIR,
    VERIFY_OBSERVER_HISTORY, ASSESS_OBSERVER_HISTORY
};

static jbyteArray verify(JNIEnv *env, enum verification operation, jint mode,
                         jbyteArray definition, jbyteArray election, jbyteArray evidence, jbyteArray later) {
    if (!definition || !election)
        return fail(env, "java/lang/NullPointerException", "verification pins");
    if ((*env)->GetArrayLength(env, definition) != SAFEVOTE_PIN_BYTES_V1 ||
        (*env)->GetArrayLength(env, election) != SAFEVOTE_PIN_BYTES_V1)
        return fail(env, "java/lang/IllegalArgumentException", "verification pin length");

    uint8_t pin[SAFEVOTE_PIN_BYTES_V1], code[SAFEVOTE_PIN_BYTES_V1];
    (*env)->GetByteArrayRegion(env, definition, 0, sizeof pin, (jbyte *)pin);
    if ((*env)->ExceptionCheck(env)) return NULL;
    (*env)->GetByteArrayRegion(env, election, 0, sizeof code, (jbyte *)code);
    if ((*env)->ExceptionCheck(env)) return NULL;
    uint8_t *input, *output = NULL;
    size_t input_len, output_len = 0;
    const int agreement = operation == VERIFY_AGREEMENT || operation == VERIFY_AMENDED_AGREEMENT ||
        operation == VERIFY_AGREEMENT_REPORT || operation == VERIFY_AMENDED_AGREEMENT_REPORT;
    const jsize limit = operation == CHECK_PENDING_PAIR ? SAFEVOTE_MAX_PENDING_PAIR_BYTES_V1
        : operation == VERIFY_OPEN_TALLY ? SAFEVOTE_MAX_OPEN_TALLY_BYTES_V1
        : operation == VERIFY_AMENDED_RECEIPT ? SAFEVOTE_MAX_AMENDED_RECEIPT_BYTES_V1
        : operation == VERIFY_RECEIPT_LOOKUP ? SAFEVOTE_MAX_RECEIPT_LOOKUP_BYTES_V1
        : operation == VERIFY_OPEN_RECEIPT ? SAFEVOTE_MAX_OPEN_RECEIPT_BYTES_V1
        : operation == CHECK_PENDING ? SAFEVOTE_MAX_PENDING_BYTES_V1
        : operation == VERIFY_OBSERVER_HISTORY ? SAFEVOTE_MAX_OBSERVER_HISTORY_BYTES_V1
        : operation == ASSESS_OBSERVER_HISTORY ? SAFEVOTE_MAX_OBSERVER_RECENCY_BYTES_V1
        : operation == VERIFY_DEFINITION || operation == VERIFY_AMENDED_BALLOT ||
        operation == VERIFY_ADMISSIONS || operation == VERIFY_OPENING ||
        operation == VERIFY_AMENDED_CANVASS
        ? SAFEVOTE_MAX_DEFINITION_BYTES_V1
        : agreement || operation == VERIFY_TALLY || operation == VERIFY_AMENDED_TALLY ||
          operation == VERIFY_DISPOSITION
        ? SAFEVOTE_MAX_TALLY_BYTES_V1 : SAFEVOTE_MAX_RECORDED_BYTES_V1;
    if (!copy_input(env, evidence, limit, &input, &input_len)) return NULL;
    int status;
    if (operation == VERIFY_EXTENSION || agreement) {
        uint8_t *second;
        size_t second_len;
        if (!copy_input(env, later, limit, &second, &second_len)) {
            free(input);
            return NULL;
        }
        status = (operation == VERIFY_AMENDED_AGREEMENT_REPORT ? safevote_verify_amended_agreement_report_v1
                : operation == VERIFY_AGREEMENT_REPORT ? safevote_verify_agreement_report_v1
                : operation == VERIFY_AMENDED_AGREEMENT ? safevote_verify_amended_agreement_v1
                : operation == VERIFY_AGREEMENT ? safevote_verify_agreement_v1
                                                : safevote_verify_extension_v1)(
            (uint32_t)mode, pin, sizeof pin, code, sizeof code,
            input, input_len, second, second_len, &output, &output_len);
        free(second);
    } else {
        int (*single)(uint32_t, const uint8_t *, size_t, const uint8_t *, size_t,
                      const uint8_t *, size_t, uint8_t **, size_t *) =
            operation == VERIFY_AMENDED_TALLY ? safevote_verify_amended_tally_v1 :
            operation == VERIFY_AMENDED_CANVASS ? safevote_verify_amended_canvass_v1 :
            operation == VERIFY_ADMISSIONS ? safevote_verify_admissions_v1 :
            operation == VERIFY_OBSERVER_HISTORY ? safevote_verify_observer_history_v1 :
            operation == ASSESS_OBSERVER_HISTORY ? safevote_assess_observer_history_v1 :
            operation == CHECK_PENDING ? safevote_check_pending_v1 :
            operation == CHECK_PENDING_PAIR ? safevote_check_pending_pair_v1 :
            operation == VERIFY_OPENING ? safevote_verify_opening_v1 :
            operation == VERIFY_DEFINITION ? safevote_verify_definition_v1 :
            operation == VERIFY_AMENDED_BALLOT ? safevote_verify_amended_ballot_v1 :
            operation == VERIFY_AMENDED_RECEIPT ? safevote_verify_amended_receipt_v1 :
            operation == VERIFY_RECEIPT_LOOKUP ? safevote_verify_receipt_lookup_v1 :
            operation == VERIFY_OPEN_RECEIPT ? safevote_verify_open_receipt_v1 :
            operation == VERIFY_DISPOSITION ? safevote_verify_disposition_v1 :
            operation == VERIFY_OPEN_TALLY ? safevote_verify_open_tally_v1 :
            operation == VERIFY_TALLY ? safevote_verify_tally_v1 : safevote_verify_recorded_v1;
        status = single((uint32_t)mode, pin, sizeof pin, code, sizeof code,
                        input, input_len, &output, &output_len);
    }
    if (operation == CHECK_PENDING || operation == CHECK_PENDING_PAIR ||
        operation == VERIFY_AMENDED_RECEIPT || operation == VERIFY_RECEIPT_LOOKUP ||
        operation == VERIFY_OPEN_RECEIPT)
        wipe(input, input_len);
    free(input);
    return finish(env, status, output, output_len);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_verifyRecordedNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray evidence) {
    (void)cls;
    return verify(env, VERIFY_RECORDED, mode, definition, election, evidence, NULL);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_verifyReviewNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray policy, jbyteArray left, jbyteArray right) {
    (void)cls;
    if (!definition || !election || !policy || !left || !right)
        return fail(env, "java/lang/NullPointerException", "review inputs");
    const jsize rules = (*env)->GetArrayLength(env, policy);
    const int sources = rules == SAFEVOTE_REVIEW_SOURCE_POLICY_BYTES_V1;
    const jsize limit = SAFEVOTE_MAX_TALLY_BYTES_V1 +
        (sources ? SAFEVOTE_REVIEW_SOURCE_OVERHEAD_V1 : 0);
    if (mode < 0 || mode > 1 || (!sources && rules != SAFEVOTE_REVIEW_POLICY_BYTES_V1) ||
        (*env)->GetArrayLength(env, definition) != SAFEVOTE_PIN_BYTES_V1 ||
        (*env)->GetArrayLength(env, election) != SAFEVOTE_PIN_BYTES_V1 ||
        !(*env)->GetArrayLength(env, left) || !(*env)->GetArrayLength(env, right) ||
        (*env)->GetArrayLength(env, left) > limit || (*env)->GetArrayLength(env, right) > limit)
        return fail(env, "java/lang/IllegalArgumentException", "review inputs");

    jbyteArray fields[] = {definition, election, policy, left, right};
    const jsize bounds[] = {SAFEVOTE_PIN_BYTES_V1, SAFEVOTE_PIN_BYTES_V1, rules, limit, limit};
    uint8_t *bytes[5] = {NULL}, *output = NULL;
    size_t sizes[5], output_len = 0;
    for (int i = 0; i < 5; ++i) {
        if (!copy_input(env, fields[i], bounds[i], &bytes[i], &sizes[i])) {
            for (int j = 0; j < i; ++j) free(bytes[j]);
            return NULL;
        }
    }
    int status = safevote_verify_review_v1((uint32_t)mode,
        bytes[0], sizes[0], bytes[1], sizes[1], bytes[2], sizes[2],
        bytes[3], sizes[3], bytes[4], sizes[4], &output, &output_len);
    for (int i = 0; i < 5; ++i) free(bytes[i]);
    return finish(env, status, output, output_len);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_verifyExtensionNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray earlier, jbyteArray later) {
    (void)cls;
    if (!later) return fail(env, "java/lang/NullPointerException", "later");
    return verify(env, VERIFY_EXTENSION, mode, definition, election, earlier, later);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_verifyTallyNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray evidence) {
    (void)cls;
    return verify(env, VERIFY_TALLY, mode, definition, election, evidence, NULL);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_verifyOpenTallyNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray evidence) {
    (void)cls;
    return verify(env, VERIFY_OPEN_TALLY, mode, definition, election, evidence, NULL);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_verifyDispositionNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray evidence) {
    (void)cls;
    return verify(env, VERIFY_DISPOSITION, mode, definition, election, evidence, NULL);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_verifyAmendedReceiptNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray evidence) {
    (void)cls;
    return verify(env, VERIFY_AMENDED_RECEIPT, mode, definition, election, evidence, NULL);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_verifyReceiptLookupNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray evidence) {
    (void)cls;
    return verify(env, VERIFY_RECEIPT_LOOKUP, mode, definition, election, evidence, NULL);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_verifyOpenReceiptNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray evidence) {
    (void)cls;
    return verify(env, VERIFY_OPEN_RECEIPT, mode, definition, election, evidence, NULL);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_verifyDefinitionNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray evidence) {
    (void)cls;
    return verify(env, VERIFY_DEFINITION, mode, definition, election, evidence, NULL);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_verifyAdmissionsNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray evidence) {
    (void)cls;
    return verify(env, VERIFY_ADMISSIONS, mode, definition, election, evidence, NULL);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_verifyObserverHistoryNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray evidence) {
    (void)cls;
    return verify(env, VERIFY_OBSERVER_HISTORY, mode, definition, election, evidence, NULL);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_assessObserverHistoryNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray evidence) {
    (void)cls;
    return verify(env, ASSESS_OBSERVER_HISTORY, mode, definition, election, evidence, NULL);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_checkPendingNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray evidence) {
    (void)cls;
    return verify(env, CHECK_PENDING, mode, definition, election, evidence, NULL);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_checkPendingPairNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray evidence) {
    (void)cls;
    return verify(env, CHECK_PENDING_PAIR, mode, definition, election, evidence, NULL);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_verifyOpeningNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray evidence) {
    (void)cls;
    return verify(env, VERIFY_OPENING, mode, definition, election, evidence, NULL);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_verifyAmendedCanvassNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray evidence) {
    (void)cls;
    return verify(env, VERIFY_AMENDED_CANVASS, mode, definition, election, evidence, NULL);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_verifyAmendedTallyNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray evidence) {
    (void)cls;
    return verify(env, VERIFY_AMENDED_TALLY, mode, definition, election, evidence, NULL);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_verifyAmendedBallotNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray evidence) {
    (void)cls;
    return verify(env, VERIFY_AMENDED_BALLOT, mode, definition, election, evidence, NULL);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_verifyAgreementNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray left, jbyteArray right) {
    (void)cls;
    return verify(env, VERIFY_AGREEMENT, mode, definition, election, left, right);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_verifyAmendedAgreementNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray left, jbyteArray right) {
    (void)cls;
    return verify(env, VERIFY_AMENDED_AGREEMENT, mode, definition, election, left, right);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_verifyAgreementReportNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray left, jbyteArray right) {
    (void)cls;
    return verify(env, VERIFY_AGREEMENT_REPORT, mode, definition, election, left, right);
}

JNIEXPORT jbyteArray JNICALL Java_org_safevote_SafeVote_verifyAmendedAgreementReportNative(
        JNIEnv *env, jclass cls, jint mode, jbyteArray definition, jbyteArray election,
        jbyteArray left, jbyteArray right) {
    (void)cls;
    return verify(env, VERIFY_AMENDED_AGREEMENT_REPORT, mode, definition, election, left, right);
}
