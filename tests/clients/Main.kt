import org.safevote.SafeVote
import java.io.File

fun main() {
    val directory = System.getenv("SAFEVOTE_TEST_RECORDING")
    val fixture = System.getenv("SAFEVOTE_TEST_SEAL_FIXTURE")
    val response = when {
        directory != null -> {
            val pin = File(directory, "definition.bin").readBytes()
            val code = File(directory, "election.bin").readBytes()
            val evidence = File(directory, "evidence.bin").readBytes()
            for ((a, b) in listOf(ByteArray(31) to code, pin to ByteArray(33))) {
                try {
                    SafeVote.verifyRecorded(SafeVote.Mode.TEST, a, b, evidence)
                    error("accepted malformed recording pin")
                } catch (_: IllegalArgumentException) {}
            }
            val result = SafeVote.verifyRecorded(SafeVote.Mode.TEST, pin, code, evidence)
            val saved = File(directory, "tracker.bin").readBytes()
            fun match(tracker: ByteArray) =
                SafeVote.verifyMyRecording(SafeVote.Mode.TEST, pin, code, evidence, tracker)
            for (bad in listOf(ByteArray(31), ByteArray(33))) {
                try {
                    match(bad)
                    error("accepted malformed saved tracker")
                } catch (_: IllegalArgumentException) {}
            }
            check(match(saved).contentEquals(result))
            val wrong = saved.copyOf()
            wrong[31] = (wrong[31].toInt() xor 1).toByte()
            val expected = if (result.decodeToString().startsWith("recorded "))
                "refuse host.tracker-mismatch".encodeToByteArray() else result
            check(match(wrong).contentEquals(expected))
            if (result.decodeToString().startsWith("recorded ")) {
                val live = SafeVote.verifyRecorded(SafeVote.Mode.LIVE, pin, code, evidence)
                check(live.decodeToString() == "refuse definition.invalid")
                try {
                    SafeVote.verifyRecorded(SafeVote.Mode.TEST, pin, code, ByteArray(4 * 1024 * 1024 + 1))
                    error("accepted oversized recording")
                } catch (_: IllegalArgumentException) {}
            }
            result
        }
        fixture != null -> SafeVote.seal(File(fixture).readBytes())
        else -> SafeVote.evaluate(System.`in`.readBytes())
    }
    System.out.write(response)
}
