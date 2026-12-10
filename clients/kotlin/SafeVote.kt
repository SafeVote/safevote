package org.safevote

object SafeVote {
    init { System.loadLibrary("safevote_jni") }

    /** One UTF-8 request and response. Domain errors are JSON with ok=false. */
    @JvmStatic external fun evaluate(request: ByteArray): ByteArray

    /** Local synthetic drafts only. Never log or transmit the private packet. */
    @JvmStatic external fun seal(request: ByteArray): ByteArray
}
