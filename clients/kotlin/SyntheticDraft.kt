package org.safevote

/**
 * Offline synthetic elections only. No live mode, key storage or transport.
 * Supply authenticated pins and fresh seed bytes. Never log inputs or replies.
 * Callers own their input arrays, the review passed to the callback and
 * returned bytes. Clear them when no longer needed, even on callback failure.
 * Neither constant-time operation nor memory erasure is guaranteed.
 */
class SyntheticDraft private constructor() {
    companion object {
        init { System.loadLibrary("safevote_draft_jni") }

        /**
         * Read the authorized synthetic ballot before collecting choices.
         * Returns exact UTF-8 presentation JSON or "refuse <code>". Does not
         * create a draft session or reserve a ballot slot.
         */
        fun present(definitionPin: ByteArray, electionCode: ByteArray, handle: ByteArray,
                    credential: ByteArray, evidence: ByteArray): ByteArray =
            presentNative(definitionPin, electionCode, handle, credential, evidence)

        @JvmStatic
        private external fun presentNative(pin: ByteArray, code: ByteArray, handle: ByteArray,
                                           credential: ByteArray, evidence: ByteArray): ByteArray

        /**
         * Recheck the account and both SVA1 packets. Return the presentation
         * for a consistent extension (including no change), or a refusal.
         * Clear earlier choices on change or refusal. This does not prove freshness.
         */
        fun refresh(definitionPin: ByteArray, electionCode: ByteArray, handle: ByteArray,
                    credential: ByteArray, evidence: ByteArray, nextEvidence: ByteArray): ByteArray =
            refreshNative(definitionPin, electionCode, handle, credential, evidence, nextEvidence)

        @JvmStatic
        private external fun refreshNative(pin: ByteArray, code: ByteArray, handle: ByteArray,
            credential: ByteArray, evidence: ByteArray, nextEvidence: ByteArray): ByteArray

        /**
         * Check a replacement public credential against a strictly longer
         * witnessed history for the same account. Clear old choices and reviews.
         * Returns the new ballot presentation or a refusal, without changing any key.
         */
        fun checkReissue(definitionPin: ByteArray, electionCode: ByteArray, handle: ByteArray,
                    credential: ByteArray, evidence: ByteArray, nextEvidence: ByteArray,
                    replacement: ByteArray): ByteArray =
            reissueNative(definitionPin, electionCode, handle, credential, evidence, nextEvidence, replacement)

        @JvmStatic
        private external fun reissueNative(pin: ByteArray, code: ByteArray, handle: ByteArray,
            credential: ByteArray, evidence: ByteArray, nextEvidence: ByteArray,
            replacement: ByteArray): ByteArray

        /**
         * On refusal return the original UTF-8 "refuse <code>" without invoking review.
         * Otherwise inspect the SVP1 bytes and sign only after review. The callback
         * owns the session for its duration, including any work on another thread.
         * Returning or throwing invalidates it and releases all native resources.
         */
        fun withReview(
            definitionPin: ByteArray, electionCode: ByteArray, handle: ByteArray,
            credential: ByteArray, seed: ByteArray, choices: ByteArray, evidence: ByteArray,
            review: (ByteArray, SyntheticDraft) -> ByteArray
        ): ByteArray = withDraft(review) { draft ->
            draft.beginNative(definitionPin, electionCode, handle,
                credential, seed, choices, evidence, draft.slot)
        }

        /**
         * Supply a private compact UTF-8 sv2/select/1 envelope bound to the
         * displayed presentation and a fresh seed. As with withReview, the
         * callback runs only on success and owns the session until it returns.
         */
        fun withSelection(
            definitionPin: ByteArray, electionCode: ByteArray, handle: ByteArray,
            credential: ByteArray, seed: ByteArray, selection: ByteArray, evidence: ByteArray,
            review: (ByteArray, SyntheticDraft) -> ByteArray
        ): ByteArray = withDraft(review) { draft ->
            draft.selectNative(definitionPin, electionCode, handle,
                credential, seed, selection, evidence, draft.slot)
        }

        private inline fun withDraft(
            review: (ByteArray, SyntheticDraft) -> ByteArray,
            start: (SyntheticDraft) -> ByteArray
        ): ByteArray {
            val draft = SyntheticDraft()
            try {
                val reply = start(draft)
                return if (draft.slot[0] == 0L) reply else review(reply, draft)
            } finally {
                draft.release()
            }
        }
    }

    // One native owner. Serialize retrieval, use and release even when the
    // callback hands the session to another thread or exits during a call.
    private val slot = LongArray(1)

    @Synchronized
    private fun release() {
        val ptr = slot[0]
        slot[0] = 0L
        if (ptr != 0L) freeNative(ptr)
    }

    @Synchronized
    private fun consume(operation: (Long) -> ByteArray): ByteArray {
        val ptr = slot[0]
        check(ptr != 0L) { "draft closed" }
        try {
            return operation(ptr)
        } finally {
            release()
        }
    }

    /** One attempt, including malformed inputs. SVB1 is a candidate for submission. */
    fun finish(definitionPin: ByteArray, electionCode: ByteArray,
               evidence: ByteArray, signature: ByteArray): ByteArray =
        consume { finishNative(it, definitionPin, electionCode, evidence, signature) }

    /** One attempt. A successful cancellation returns UTF-8 "cancelled". */
    fun cancel(): ByteArray = consume { cancelNative(it) }

    private external fun beginNative(pin: ByteArray, code: ByteArray, handle: ByteArray,
        credential: ByteArray, seed: ByteArray, choices: ByteArray, evidence: ByteArray,
        slot: LongArray): ByteArray
    private external fun selectNative(pin: ByteArray, code: ByteArray, handle: ByteArray,
        credential: ByteArray, seed: ByteArray, selection: ByteArray, evidence: ByteArray,
        slot: LongArray): ByteArray
    private external fun finishNative(ptr: Long, pin: ByteArray, code: ByteArray,
        evidence: ByteArray, signature: ByteArray): ByteArray
    private external fun cancelNative(ptr: Long): ByteArray
    private external fun freeNative(ptr: Long)
}
