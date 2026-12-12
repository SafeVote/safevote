import org.safevote.SafeVote
import java.io.File

fun main() {
    System.getenv("SAFEVOTE_TEST_LOG_ENTRY")?.let { path ->
        val entry = File(path).readBytes()
        if (entry.isEmpty()) {
            try {
                SafeVote.decodeLogEntry(ByteArray(65536))
                error("accepted oversized log entry")
            } catch (e: IllegalArgumentException) {
                check(e.message == "request-limit")
            }
        }
        System.out.write(SafeVote.decodeLogEntry(entry))
        return
    }
    val review = System.getenv("SAFEVOTE_TEST_REVIEW")
    val amendedAgreement = System.getenv("SAFEVOTE_TEST_AMENDED_AGREEMENT")
    val agreement = amendedAgreement ?: System.getenv("SAFEVOTE_TEST_AGREEMENT")
    val definition = System.getenv("SAFEVOTE_TEST_DEFINITION")
    val amended = System.getenv("SAFEVOTE_TEST_AMENDED_BALLOT")
    val admissions = System.getenv("SAFEVOTE_TEST_ADMISSIONS")
    val recency = System.getenv("SAFEVOTE_TEST_OBSERVER_RECENCY")
    val observer = recency ?: System.getenv("SAFEVOTE_TEST_OBSERVER")
    val pendingPair = System.getenv("SAFEVOTE_TEST_PENDING_PAIR")
    val pending = pendingPair ?: System.getenv("SAFEVOTE_TEST_PENDING")
    val opening = System.getenv("SAFEVOTE_TEST_OPENING")
    val canvass = System.getenv("SAFEVOTE_TEST_AMENDED_CANVASS")
    val amendedTally = System.getenv("SAFEVOTE_TEST_AMENDED_TALLY")
    val amendedReceipt = System.getenv("SAFEVOTE_TEST_AMENDED_RECEIPT")
    val openReceipt = System.getenv("SAFEVOTE_TEST_OPEN_RECEIPT")
    val receiptLookup = openReceipt ?: System.getenv("SAFEVOTE_TEST_RECEIPT_LOOKUP")
    val disposition = System.getenv("SAFEVOTE_TEST_DISPOSITION")
    val openTally = System.getenv("SAFEVOTE_TEST_OPEN_TALLY")
    val packet = definition ?: amended ?: admissions ?: observer ?: pending ?: opening ?: canvass ?:
        amendedTally ?: amendedReceipt ?: receiptLookup ?: disposition ?: openTally ?: System.getenv("SAFEVOTE_TEST_TALLY")
    val extension = System.getenv("SAFEVOTE_TEST_EXTENSION")
    val directory = System.getenv("SAFEVOTE_TEST_RECORDING")
    val response = when {
        review != null -> {
            fun read(name: String) = File(review, name).readBytes()
            SafeVote.verifyReview(SafeVote.Mode.TEST, read("definition.bin"), read("election.bin"),
                read("policy.bin"), read("left.bin"), read("right.bin"))
        }
        agreement != null -> {
            val times = System.getenv("SAFEVOTE_TEST_TIMES") != null
            val verifyPair = when {
                times && amendedAgreement != null -> SafeVote::verifyAmendedAgreementReport
                times -> SafeVote::verifyAgreementReport
                amendedAgreement != null -> SafeVote::verifyAmendedAgreement
                else -> SafeVote::verifyAgreement
            }
            val pin = File(agreement, "definition.bin").readBytes()
            val code = File(agreement, "election.bin").readBytes()
            val left = File(agreement, "left.bin").readBytes()
            val right = File(agreement, "right.bin").readBytes()
            fun compare(a: ByteArray, b: ByteArray) =
                verifyPair(SafeVote.Mode.TEST, pin, code, a, b)
            val result = compare(left, right)
            if (result.decodeToString().startsWith("agreed ")) {
                for ((a, b) in listOf(ByteArray(31) to code, pin to ByteArray(33))) {
                    try {
                        val reply = verifyPair(SafeVote.Mode.TEST, a, b, left, right)
                        error("malformed agreement pin produced ${reply.size} bytes")
                    } catch (_: IllegalArgumentException) {}
                }
                val live = verifyPair(SafeVote.Mode.LIVE, pin, code, left, right)
                check(live.decodeToString() == "refuse definition.invalid")
                for (bad in listOf(ByteArray(0), ByteArray(16 * 1024 * 1024 + 1))) {
                    for ((a, b) in listOf(bad to right, left to bad)) {
                        try {
                            compare(a, b)
                            error("accepted invalid agreement packet length")
                        } catch (_: IllegalArgumentException) {}
                    }
                }
            }
            result
        }
        packet != null -> {
            val verify = when {
                definition != null -> SafeVote::verifyDefinition
                amended != null -> SafeVote::verifyAmendedBallot
                admissions != null -> SafeVote::verifyAdmissions
                recency != null -> SafeVote::assessObserverHistory
                observer != null -> SafeVote::verifyObserverHistory
                pendingPair != null -> SafeVote::checkPendingPair
                pending != null -> SafeVote::checkPending
                opening != null -> SafeVote::verifyOpening
                canvass != null -> SafeVote::verifyAmendedCanvass
                amendedTally != null -> SafeVote::verifyAmendedTally
                amendedReceipt != null -> SafeVote::verifyAmendedReceipt
                openReceipt != null -> SafeVote::verifyOpenReceipt
                receiptLookup != null -> SafeVote::verifyReceiptLookup
                disposition != null -> SafeVote::verifyDisposition
                openTally != null -> SafeVote::verifyOpenTally
                else -> SafeVote::verifyTally
            }
            val pin = File(packet, "definition.bin").readBytes()
            val code = File(packet, "election.bin").readBytes()
            val evidence = File(packet, "evidence.bin").readBytes()
            val result = verify(SafeVote.Mode.TEST, pin, code, evidence)
            if (!result.decodeToString().startsWith("refuse ") &&
                (openTally == null || System.getenv("SAFEVOTE_TEST_OPEN_LIMITS") == "1") &&
                (receiptLookup == null || System.getenv("SAFEVOTE_TEST_RECEIPT_LIMITS") == "1") &&
                ((pending == null && amendedReceipt == null) || System.getenv("SAFEVOTE_TEST_PENDING_LIMITS") == "1")) {
                for ((a, b) in listOf(ByteArray(31) to code, pin to ByteArray(33))) {
                    try {
                        verify(SafeVote.Mode.TEST, a, b, evidence).also { error("accepted invalid input") }
                    } catch (_: IllegalArgumentException) {}
                }
                val live = verify(SafeVote.Mode.LIVE, pin, code, evidence)
                val expected = if (openTally != null || amendedReceipt != null || receiptLookup != null ||
                    disposition != null || pending != null || observer != null)
                    "refuse invalid-arguments" else "refuse definition.invalid"
                check(live.decodeToString() == expected)
                val limit = when {
                    openReceipt != null -> 82 * 1024 * 1024 + 36
                    openTally != null -> 82 * 1024 * 1024
                    amendedReceipt != null || receiptLookup != null -> 16 * 1024 * 1024 + 36
                    observer != null -> 16 * 1024 * 1024 + 8232 + if (recency != null) 24 else 0
                    pendingPair != null -> 48 * 1024 * 1024 + 76
                    pending != null -> 32 * 1024 * 1024 + 72
                    else -> 16 * 1024 * 1024
                }
                val malformed = verify(SafeVote.Mode.TEST, pin, code, ByteArray(limit))
                check(malformed.decodeToString() == "refuse invalid-wire")
                try {
                    verify(SafeVote.Mode.TEST, pin, code, ByteArray(limit + 1)).also { error("accepted invalid input") }
                } catch (_: IllegalArgumentException) {}
            }
            result
        }
        extension != null -> {
            val pin = File(extension, "definition.bin").readBytes()
            val code = File(extension, "election.bin").readBytes()
            val earlier = File(extension, "earlier.bin").readBytes()
            val later = File(extension, "later.bin").readBytes()
            fun compare(a: ByteArray, b: ByteArray) =
                SafeVote.verifyExtension(SafeVote.Mode.TEST, pin, code, a, b)
            val result = compare(earlier, later)
            if (result.decodeToString().startsWith("consistent ")) {
                for (bad in listOf(ByteArray(0), ByteArray(4 * 1024 * 1024 + 1))) {
                    for ((a, b) in listOf(bad to later, earlier to bad)) {
                        try {
                            compare(a, b)
                            error("accepted invalid view length")
                        } catch (_: IllegalArgumentException) {}
                    }
                }
            }
            result
        }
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
        else -> {
            System.err.println("Expected a Format 2 fixture selector.")
            kotlin.system.exitProcess(2)
        }
    }
    System.out.write(response)
}
