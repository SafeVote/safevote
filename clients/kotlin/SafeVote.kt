package org.safevote

object SafeVote {
    init { System.loadLibrary("safevote_jni") }

    enum class Mode(internal val code: Int) { TEST(0), LIVE(1) }

    /** Decode one canonical public log entry (up to 65,535 bytes). Returns UTF-8 JSON
     * with the exact public fields or a Lean refusal. Decoding alone does not authenticate the entry. */
    @JvmStatic external fun decodeLogEntry(entry: ByteArray): ByteArray

    /** Supply a trusted mode and two independent 32-byte pins. The response
     * is UTF-8 text, either "recorded <tracker> <root> <index>" or "refuse <code>". */
    @JvmStatic fun verifyRecorded(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                  evidence: ByteArray): ByteArray =
        verifyRecordedNative(mode.code, definitionPin, electionCode, evidence)

    /** Verify public SVT1 evidence with independent 32-byte pins. Returns the
     * original UTF-8 JSON report or "refuse <code>" without a trailing newline. */
    @JvmStatic fun verifyTally(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                               evidence: ByteArray): ByteArray =
        verifyTallyNative(mode.code, definitionPin, electionCode, evidence)

    /** Test mode only. Verify a combined SVU1 tally (up to 82 MiB) against the two
     * independent pins. Returns the UTF-8 count report or "refuse <code>". */
    @JvmStatic fun verifyOpenTally(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                   evidence: ByteArray): ByteArray =
        verifyOpenTallyNative(mode.code, definitionPin, electionCode, evidence)

    /** Test mode only. Verify an SVT1 tally and the counted status of each
     * admitted ballot. Returns the original UTF-8 JSON or "refuse <code>". */
    @JvmStatic fun verifyDisposition(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                     evidence: ByteArray): ByteArray =
        verifyDispositionNative(mode.code, definitionPin, electionCode, evidence)

    /** Replay SVX1 for the supplied tracker and revision under the independent pins. */
    @JvmStatic fun verifyAmendedReceipt(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                        evidence: ByteArray): ByteArray =
        verifyAmendedReceiptNative(mode.code, definitionPin, electionCode, evidence)

    /** Test mode only. Look up a private 32-byte tracker and 4-byte big-endian revision
     * followed by the signed SVT1 tally. Keep this request on the voter's device. */
    @JvmStatic fun verifyReceiptLookup(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                       evidence: ByteArray): ByteArray =
        verifyReceiptLookupNative(mode.code, definitionPin, electionCode, evidence)

    /** Check the same private tracker and revision against a complete SVU1 test tally. */
    @JvmStatic fun verifyOpenReceipt(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                     evidence: ByteArray): ByteArray =
        verifyOpenReceiptNative(mode.code, definitionPin, electionCode, evidence)

    /** Verify the witnessed pre-close definition history with independent pins. */
    @JvmStatic fun verifyDefinition(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                    evidence: ByteArray): ByteArray =
        verifyDefinitionNative(mode.code, definitionPin, electionCode, evidence)

    /** Verify every pre-close admission. Retained parts do not establish counting. */
    @JvmStatic fun verifyAdmissions(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                    evidence: ByteArray): ByteArray =
        verifyAdmissionsNative(mode.code, definitionPin, electionCode, evidence)

    /** Test mode only. Supply the independently trusted 32-byte observer code
     * followed by the exact SVJ1 file. Authentication establishes neither
     * freshness nor independence from other sources. */
    @JvmStatic fun verifyObserverHistory(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                         evidence: ByteArray): ByteArray =
        verifyObserverHistoryNative(mode.code, definitionPin, electionCode, evidence)

    /** Test mode only. Prepend now, maximum age and future skew in seconds
     * (three unsigned big-endian 64-bit values) to the observer verification request.
     * Each value must be at most 2^53 - 1. Recency covers both the signed
     * collection time and a witness quorum. A newer record may still exist. */
    @JvmStatic fun assessObserverHistory(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                         evidence: ByteArray): ByteArray =
        assessObserverHistoryNative(mode.code, definitionPin, electionCode, evidence)

    /** Test mode only. Compare a private saved submission with a witnessed history
     * locally. The JSON status describes only the saved position in that history.
     * Keep the request on the voter’s device. */
    @JvmStatic fun checkPending(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                               evidence: ByteArray): ByteArray =
        checkPendingNative(mode.code, definitionPin, electionCode, evidence)

    /** Test mode only. Compare a private saved submission with two witnessed
     * histories locally. Frame the first SVA1 with its big-endian u32 length.
     * Neither the findings nor their relation establish freshness or counting. */
    @JvmStatic fun checkPendingPair(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                   evidence: ByteArray): ByteArray =
        checkPendingPairNative(mode.code, definitionPin, electionCode, evidence)

    /** Verify SVO1 evidence under independent pins. The UTF-8 reply is a
     * refusal or a JSON report. Check quorum even on a verified report. */
    @JvmStatic fun verifyOpening(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                 evidence: ByteArray): ByteArray =
        verifyOpeningNative(mode.code, definitionPin, electionCode, evidence)

    /** Verify both closes and the selected ballots. This does not verify tally totals. */
    @JvmStatic fun verifyAmendedCanvass(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                        evidence: ByteArray): ByteArray =
        verifyAmendedCanvassNative(mode.code, definitionPin, electionCode, evidence)

    /** Verify the witnessed tally after election rule changes, including both closes. */
    @JvmStatic fun verifyAmendedTally(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                      evidence: ByteArray): ByteArray =
        verifyAmendedTallyNative(mode.code, definitionPin, electionCode, evidence)

    /** Verify a signed ballot in its amended state. This does not establish counting. */
    @JvmStatic fun verifyAmendedBallot(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                       evidence: ByteArray): ByteArray =
        verifyAmendedBallotNative(mode.code, definitionPin, electionCode, evidence)

    /** Independently verify two SVT1 packets under the same trusted pins.
     * Returns "agreed <rootHex> <size>" or "refuse <code>" as UTF-8 bytes. */
    @JvmStatic fun verifyAgreement(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                   left: ByteArray, right: ByteArray): ByteArray {
        require(left.isNotEmpty() && right.isNotEmpty()) { "Expected two nonempty tally packets" }
        return verifyAgreementNative(mode.code, definitionPin, electionCode, left, right)
    }

    /** Independently verify two SVX1 packets under the same trusted pins.
     * Returns "agreed <rootHex> <size>" or "refuse <code>" as UTF-8 bytes. */
    @JvmStatic fun verifyAmendedAgreement(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                   left: ByteArray, right: ByteArray): ByteArray {
        require(left.isNotEmpty() && right.isNotEmpty()) { "Expected two nonempty tally packets" }
        return verifyAmendedAgreementNative(mode.code, definitionPin, electionCode, left, right)
    }

    /** Independently verify two SVT1 packets under the same trusted pins.
     * Returns signed times as JSON or "refuse <code>" as UTF-8 bytes. */
    @JvmStatic fun verifyAgreementReport(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                   left: ByteArray, right: ByteArray): ByteArray {
        require(left.isNotEmpty() && right.isNotEmpty()) { "Expected two nonempty tally packets" }
        return verifyAgreementReportNative(mode.code, definitionPin, electionCode, left, right)
    }

    /** Independently verify two SVX1 packets under the same trusted pins.
     * Returns signed times as JSON or "refuse <code>" as UTF-8 bytes. */
    @JvmStatic fun verifyAmendedAgreementReport(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                   left: ByteArray, right: ByteArray): ByteArray {
        require(left.isNotEmpty() && right.isNotEmpty()) { "Expected two nonempty tally packets" }
        return verifyAmendedAgreementReportNative(mode.code, definitionPin, electionCode, left, right)
    }

    /** Apply an external SVR1 policy. Inspect "satisfied" even on a JSON reply. */
    @JvmStatic fun verifyReview(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                policy: ByteArray, left: ByteArray, right: ByteArray): ByteArray =
        verifyReviewNative(mode.code, definitionPin, electionCode, policy, left, right)

    /** Replay both recordings. Equal logs are consistent. No freshness claim. */
    @JvmStatic fun verifyExtension(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                   earlier: ByteArray, later: ByteArray): ByteArray {
        require(earlier.isNotEmpty() && later.isNotEmpty()) { "Expected two nonempty recordings" }
        return verifyExtensionNative(mode.code, definitionPin, electionCode, earlier, later)
    }

    /** Match the verified recording to a tracker saved separately by the voter. */
    @JvmStatic fun verifyMyRecording(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                     evidence: ByteArray, savedTracker: ByteArray): ByteArray {
        require(savedTracker.size == 32) { "Expected a 32-byte saved tracker" }
        val expected = savedTracker.copyOf().joinToString("") { "%02x".format(it) }
        val reply = verifyRecorded(mode, definitionPin, electionCode, evidence)
        val text = reply.decodeToString()
        if (text.startsWith("recorded ") && !text.startsWith("recorded $expected ")) {
            return "refuse host.tracker-mismatch".encodeToByteArray()
        }
        return reply
    }

    @JvmStatic private external fun verifyTallyNative(mode: Int, definitionPin: ByteArray,
                                                      electionCode: ByteArray, evidence: ByteArray): ByteArray

    @JvmStatic private external fun verifyOpenTallyNative(mode: Int, definitionPin: ByteArray,
                                                          electionCode: ByteArray, evidence: ByteArray): ByteArray

    @JvmStatic private external fun verifyDispositionNative(mode: Int, definitionPin: ByteArray,
                                                            electionCode: ByteArray, evidence: ByteArray): ByteArray

    @JvmStatic private external fun verifyAmendedReceiptNative(mode: Int, definitionPin: ByteArray,
                                                               electionCode: ByteArray, evidence: ByteArray): ByteArray

    @JvmStatic private external fun verifyReceiptLookupNative(mode: Int, definitionPin: ByteArray,
                                                              electionCode: ByteArray, evidence: ByteArray): ByteArray

    @JvmStatic private external fun verifyOpenReceiptNative(mode: Int, definitionPin: ByteArray,
                                                            electionCode: ByteArray, evidence: ByteArray): ByteArray

    @JvmStatic private external fun verifyDefinitionNative(mode: Int, definitionPin: ByteArray,
                                                           electionCode: ByteArray, evidence: ByteArray): ByteArray

    @JvmStatic private external fun verifyAdmissionsNative(mode: Int, definitionPin: ByteArray,
                                                           electionCode: ByteArray, evidence: ByteArray): ByteArray

    @JvmStatic private external fun verifyObserverHistoryNative(mode: Int, definitionPin: ByteArray,
                                                                electionCode: ByteArray, evidence: ByteArray): ByteArray

    @JvmStatic private external fun assessObserverHistoryNative(mode: Int, definitionPin: ByteArray,
                                                                electionCode: ByteArray, evidence: ByteArray): ByteArray

    @JvmStatic private external fun checkPendingNative(mode: Int, definitionPin: ByteArray,
                                                      electionCode: ByteArray, evidence: ByteArray): ByteArray

    @JvmStatic private external fun checkPendingPairNative(mode: Int, definitionPin: ByteArray,
                                                          electionCode: ByteArray, evidence: ByteArray): ByteArray

    @JvmStatic private external fun verifyOpeningNative(mode: Int, definitionPin: ByteArray,
                                                        electionCode: ByteArray, evidence: ByteArray): ByteArray

    @JvmStatic private external fun verifyAmendedCanvassNative(mode: Int, definitionPin: ByteArray,
                                                               electionCode: ByteArray, evidence: ByteArray): ByteArray

    @JvmStatic private external fun verifyAmendedTallyNative(mode: Int, definitionPin: ByteArray,
                                                             electionCode: ByteArray, evidence: ByteArray): ByteArray

    @JvmStatic private external fun verifyAmendedBallotNative(mode: Int, definitionPin: ByteArray,
                                                              electionCode: ByteArray, evidence: ByteArray): ByteArray

    @JvmStatic private external fun verifyAgreementNative(mode: Int, definitionPin: ByteArray,
                                                          electionCode: ByteArray, left: ByteArray,
                                                          right: ByteArray): ByteArray

    @JvmStatic private external fun verifyAmendedAgreementNative(mode: Int, definitionPin: ByteArray,
                                                          electionCode: ByteArray, left: ByteArray,
                                                          right: ByteArray): ByteArray

    @JvmStatic private external fun verifyAgreementReportNative(mode: Int, definitionPin: ByteArray,
                                                          electionCode: ByteArray, left: ByteArray,
                                                          right: ByteArray): ByteArray

    @JvmStatic private external fun verifyAmendedAgreementReportNative(mode: Int, definitionPin: ByteArray,
                                                          electionCode: ByteArray, left: ByteArray,
                                                          right: ByteArray): ByteArray

    @JvmStatic private external fun verifyReviewNative(mode: Int, definitionPin: ByteArray,
                                                       electionCode: ByteArray, policy: ByteArray,
                                                       left: ByteArray, right: ByteArray): ByteArray

    @JvmStatic private external fun verifyExtensionNative(mode: Int, definitionPin: ByteArray,
                                                          electionCode: ByteArray, earlier: ByteArray,
                                                          later: ByteArray): ByteArray

    @JvmStatic private external fun verifyRecordedNative(mode: Int, definitionPin: ByteArray,
                                                         electionCode: ByteArray, evidence: ByteArray): ByteArray
}
