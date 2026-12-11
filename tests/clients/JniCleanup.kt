// A serial JVM or Android replay of the signed Swift benchmark packet. Only the
// disposable JNI build contains the observer and allocation failure switch.
import java.io.DataInputStream
import org.safevote.SyntheticDraft

private external fun boundary(expected: Int, failAt: Int = 0)

private inline fun <reified T : Throwable> expectFailure(call: () -> Unit) {
    check(runCatching(call).exceptionOrNull() is T)
}

fun main() {
    val input = DataInputStream(System.`in`.buffered())
    fun frame(): ByteArray {
        val n = input.readInt()
        require(n in 1..(16 shl 20))
        return ByteArray(n).also { input.readFully(it) }
    }
    val pin = frame()
    val code = frame()
    val handle = frame()
    val credential = frame()
    val seed = frame()
    val selection = frame()
    val evidence = frame()
    val signature = frame()
    val presentation = frame()
    val review = frame()
    val submission = frame()
    val stale = frame()
    check(input.read() == -1)
    val inputs = listOf(pin, code, handle, credential, seed, selection, evidence, signature, stale)
    val original = inputs.map { it.copyOf() }
    check(SyntheticDraft.present(pin, code, handle, credential, evidence).contentEquals(presentation))
    boundary(5)

    fun select(choices: ByteArray, action: (SyntheticDraft) -> ByteArray) =
        SyntheticDraft.withSelection(pin, code, handle, credential, seed, choices, evidence) { raw, draft ->
            // The seven copies must already be clear before review starts.
            boundary(7)
            check(raw.contentEquals(review))
            action(draft)
        }
    fun SyntheticDraft.submit() = finish(pin, code, evidence, signature)
    val noReview: (SyntheticDraft) -> Nothing = { error("unexpected review") }

    for (i in 1..7) {
        boundary(0, i)
        expectFailure<OutOfMemoryError> { select(selection, noReview) }
        boundary(i - 1)
    }
    expectFailure<IllegalArgumentException> { select(ByteArray((160 shl 10) + 1), noReview) }
    boundary(5)
    check(select(stale, noReview).decodeToString() == "refuse ballot.state")
    boundary(7)
    check(select(selection) { it.cancel() }.decodeToString() == "cancelled")
    boundary(0)
    // Dropping the session must not invalidate the caller's review, even
    // on a throwing callback. No additional inputs may reach the bridge.
    lateinit var escaped: SyntheticDraft
    lateinit var retained: ByteArray
    class Interrupted : Exception()
    expectFailure<Interrupted> {
        SyntheticDraft.withSelection(pin, code, handle, credential, seed, selection, evidence) { raw, draft ->
            boundary(7)
            escaped = draft
            retained = raw
            throw Interrupted()
        }
    }
    expectFailure<IllegalStateException> { escaped.cancel() }
    expectFailure<IllegalStateException> { escaped.submit() }
    boundary(0)
    check(retained.contentEquals(review))
    retained.fill(0)

    // Even a failure while copying the final signature consumes the draft.
    for (i in 1..4) {
        select(selection) { draft ->
            boundary(0, i)
            expectFailure<OutOfMemoryError> { draft.submit() }
            boundary(i - 1)
            expectFailure<IllegalStateException> { draft.cancel() }
            byteArrayOf()
        }
    }
    check(select(selection) { it.submit() }.contentEquals(submission))
    boundary(4)
    check(inputs.indices.all { inputs[it].contentEquals(original[it]) })
    println("JNI cleanup checked")
}
