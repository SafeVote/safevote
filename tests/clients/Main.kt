import org.safevote.SafeVote
import java.io.File

fun main() {
    val fixture = System.getenv("SAFEVOTE_TEST_SEAL_FIXTURE")
    val response = if (fixture != null) SafeVote.seal(File(fixture).readBytes())
                   else SafeVote.evaluate(System.`in`.readBytes())
    System.out.write(response)
}
