import CurveRows.Base
import SafeVote.Format2.CheckReport

namespace CurveRows
open SafeVote SafeVote.Profile SafeVote.Format2

def check (c : Context) : IO Unit := do
  let (entry,body) ← c.row "check-report"
  let wire := LogEntry.codec.encode entry
  let verify := CheckReport.verifyWithAuthorities c.auth
  let report ← IO.ofExcept (verify c.code [wire] 0 body)
  let subject := sha "county check-report draft tracker".toUTF8
  unless report.body.subject.val == subject && report.body.checkpoint.isNone &&
      report.body.outcome.val == "draft-mismatch" && report.body.time == 1800000010 &&
      Cbor.encode (.array report.entry.publicFields) == Cbor.encode (.array [.bytes subject,.text "draft-mismatch"]) &&
      CheckReport.codec.encode report.body == body do
    throw (IO.userError "check-report fixture fields differ")

  refused (verify c.other [wire] 0 body) "row.id"
  let rebound := {entry with id := ContestProof.digest (CheckReport.message c.other report.body)}
  refused (verify c.other [LogEntry.codec.encode rebound] 0 body) "row.signature"

  -- Change the last signature byte and update its enclosing body digest.
  let last := body.size - 1
  let damaged := body.set! last (body[last]! ^^^ 1)
  let changed := {entry with bodyDigest := ContestProof.digest damaged}
  refused (verify c.code [LogEntry.codec.encode changed] 0 damaged) "row.signature"

end CurveRows
