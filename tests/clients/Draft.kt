import java.io.DataInputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.FutureTask
import org.safevote.SyntheticDraft

private fun DataInputStream.frame(max: Int): ByteArray {
    val n = readInt()
    require(n in 0..max)
    return ByteArray(n).also { readFully(it) }
}

private inline fun <reified T : Throwable> expectFailure(call: () -> Unit) {
    val error = runCatching(call).exceptionOrNull()
    check(error is T)
}

fun main() {
    val input = DataInputStream(System.`in`.buffered())
    val packet = 16 shl 20
    val pin = input.frame(32)
    val code = input.frame(32)
    val handle = input.frame(32)
    val credential = input.frame(1 shl 20)
    val seed = input.frame(32)
    val choices = input.frame(160 shl 10)
    val evidence = input.frame(packet)
    val signature = input.frame(4213)
    val review = input.frame(packet)
    val submission = input.frame(packet)
    val changedEvidence = input.frame(packet)
    val presentation = input.frame(packet)
    val selection = input.frame(160 shl 10)
    val staleSelection = input.frame(160 shl 10)
    val borrowed = listOf(seed, choices, selection, staleSelection, signature)
    val originals = borrowed.map { it.copyOf() }
    val quiet = input.frame(32)
    val key = input.frame(1 shl 20)
    val before = input.frame(packet)
    val after = input.frame(packet)
    val reissuePin = input.frame(32)
    val reissueCode = input.frame(32)
    val voter = input.frame(32)
    val oldKey = input.frame(1 shl 20)
    val newKey = input.frame(1 shl 20)
    val oldHistory = input.frame(packet)
    val newHistory = input.frame(packet)
    check(input.read() == -1)
    val expected = SyntheticDraft.present(reissuePin, reissueCode, voter, newKey, newHistory)
    check(expected.first() == '{'.code.toByte())
    fun reissue(replacement: ByteArray) =
        SyntheticDraft.checkReissue(reissuePin, reissueCode, voter, oldKey, oldHistory, newHistory, replacement)
    check(reissue(newKey).contentEquals(expected))
    check(reissue(oldKey).decodeToString() == "refuse row.body-digest")
    check(SyntheticDraft.checkReissue(reissuePin, reissueCode, voter, newKey, newHistory, oldHistory, oldKey)
        .decodeToString() == "refuse log.consistency")
    expectFailure<IllegalArgumentException> { reissue(ByteArray((1 shl 20) + 1)) }

    val amended = SyntheticDraft.present(pin, code, quiet, key, after)
    check(amended.first() == '{'.code.toByte())
    check(SyntheticDraft.refresh(pin, code, quiet, key, before, after).contentEquals(amended))
    check(SyntheticDraft.refresh(pin, code, quiet, key, after, before).decodeToString() == "refuse log.consistency")

    fun present(voter: ByteArray = handle, history: ByteArray = evidence) =
        SyntheticDraft.present(pin, code, voter, credential, history)
    check(present().contentEquals(presentation))
    check(present(voter = ByteArray(32)).decodeToString() == "refuse ballot.handle")
    check(present(history = byteArrayOf()).decodeToString() == "refuse invalid-wire")
    expectFailure<IllegalArgumentException> { present(voter = ByteArray(31)) }
    expectFailure<IllegalArgumentException> { present(history = ByteArray(packet + 1)) }

    fun refresh(next: ByteArray) =
        SyntheticDraft.refresh(pin, code, handle, credential, evidence, next)
    check(refresh(evidence).contentEquals(presentation))
    check(refresh(changedEvidence).decodeToString() == "refuse ballot.replacement")
    check(refresh(byteArrayOf()).decodeToString() == "refuse invalid-wire")
    expectFailure<IllegalArgumentException> { refresh(ByteArray(packet + 1)) }

    fun begin(action: (SyntheticDraft) -> ByteArray) =
        SyntheticDraft.withReview(pin, code, handle, credential, seed, choices, evidence) { raw, session ->
            check(raw.contentEquals(review))
            action(session)
        }
    fun SyntheticDraft.submit() = finish(pin, code, evidence, signature)
    fun SyntheticDraft.closed() {
        expectFailure<IllegalStateException> { submit() }
        expectFailure<IllegalStateException> { cancel() }
    }

    fun select(bytes: ByteArray) =
        SyntheticDraft.withSelection(pin, code, handle, credential, seed, bytes, evidence) { raw, draft ->
            check(raw.contentEquals(review))
            draft.submit().also { draft.closed() }
        }
    check(select(selection).contentEquals(submission))
    val stale = SyntheticDraft.withSelection(pin, code, handle, credential, seed, staleSelection, evidence) {
        _, _ -> error("unexpected review")
    }
    check(stale.decodeToString() == "refuse ballot.state")
    expectFailure<IllegalArgumentException> { select(ByteArray((160 shl 10) + 1)) }

    check(begin { draft -> draft.submit().also { draft.closed() } }.contentEquals(submission))
    check(begin { draft -> draft.cancel().also { draft.closed() } }.decodeToString() == "cancelled")
    check(begin { draft ->
        draft.finish(pin, code, changedEvidence, signature).also { draft.closed() }
    }.decodeToString() == "refuse session.changed")
    for (size in listOf(0, 3405, 4213)) {
        check(begin { draft ->
            draft.finish(pin, code, evidence, ByteArray(size)).also { draft.closed() }
        }.decodeToString() == "refuse ballot.signature")
    }

    begin { draft ->
        expectFailure<IllegalArgumentException> { draft.finish(pin, code, evidence, ByteArray(4214)) }
        draft.closed()
        byteArrayOf()
    }
    expectFailure<IllegalArgumentException> {
        SyntheticDraft.withReview(pin, code, handle, credential, seed.copyOf(31), choices, evidence) {
            _, _ -> error("unexpected review")
        }
    }
    val refused = SyntheticDraft.withReview(pin, code, handle, credential, seed, choices, byteArrayOf()) {
        _, _ -> error("unexpected review")
    }
    check(refused.decodeToString().startsWith("refuse "))

    // Only the session expires. Callback bytes still belong to the caller,
    // even when a callback returns them directly or retains them and throws.
    val returned = SyntheticDraft.withSelection(pin, code, handle, credential, seed, selection, evidence) {
        raw, _ -> raw
    }
    check(returned.contentEquals(review))
    lateinit var escaped: SyntheticDraft
    lateinit var retained: ByteArray
    class InterruptedReview : Exception()
    expectFailure<InterruptedReview> {
        SyntheticDraft.withReview(pin, code, handle, credential, seed, choices, evidence) { raw, draft ->
            escaped = draft
            retained = raw
            throw InterruptedReview()
        }
    }
    escaped.closed()
    check(retained.contentEquals(review))
    returned.fill(0)
    check(retained.contentEquals(review))
    retained.fill(0)
    check(borrowed.indices.all { borrowed[it].contentEquals(originals[it]) })

    // Do not predict which operation wins. Both workers must return and only
    // the winner may enter the native client with a live session.
    begin { draft ->
        val start = CountDownLatch(1)
        fun race(action: () -> ByteArray) = FutureTask {
            start.await()
            runCatching(action)
        }.also { Thread(it).start() }
        val finish = race { draft.submit() }
        val cancel = race { draft.cancel() }
        start.countDown()
        val f = finish.get()
        val c = cancel.get()
        if (f.isSuccess) {
            check(f.getOrThrow().contentEquals(submission))
            check(c.exceptionOrNull() is IllegalStateException)
        } else {
            check(f.exceptionOrNull() is IllegalStateException)
            check(c.getOrThrow().decodeToString() == "cancelled")
        }
        draft.closed()
        byteArrayOf()
    }
}
