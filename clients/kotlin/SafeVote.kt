package org.safevote

object SafeVote {
    init { System.loadLibrary("safevote_jni") }

    /** One UTF-8 request and response. Domain errors are JSON with ok=false. */
    @JvmStatic external fun evaluate(request: ByteArray): ByteArray

    /** Local synthetic drafts only. Never log or transmit the private packet. */
    @JvmStatic external fun seal(request: ByteArray): ByteArray

    enum class Mode(internal val code: Int) { TEST(0), LIVE(1) }

    /** Supply a trusted mode and two independent 32-byte pins. The response
     * is UTF-8 text, either "recorded <tracker> <root> <index>" or "refuse <code>". */
    @JvmStatic fun verifyRecorded(mode: Mode, definitionPin: ByteArray, electionCode: ByteArray,
                                  evidence: ByteArray): ByteArray =
        verifyRecordedNative(mode.code, definitionPin, electionCode, evidence)

    @JvmStatic private external fun verifyRecordedNative(mode: Int, definitionPin: ByteArray,
                                                         electionCode: ByteArray, evidence: ByteArray): ByteArray
}
