import CurveRows.Base
import SafeVote.Format2.CheckReport
import SafeVote.Format2.RollPrefix

/-! Version changes affect how the reader interprets a row. They do not
remove its position or exempt its ID from the log-wide duplicate check. -/
namespace CurveRows
open SafeVote SafeVote.Format2 SafeVote.Profile

def versions (c : Context) : IO Unit := do
  let (report,reportBody) ← c.row "check-report"
  let (amendment,amendmentBody) ← c.row "roll-amend"
  let [_,replacement] ← c.get "replacement" | throw (IO.userError "missing replacement")
  let reportWire := LogEntry.codec.encode report
  let verifyReport := CheckReport.verifyWithAuthorities c.auth c.code
  let _ ← IO.ofExcept (verifyReport [reportWire] 0 reportBody)
  let futureReport := LogEntry.codec.encode {report with version := 2}
  refused (verifyReport [futureReport] 0 reportBody) "encoding.shape"

  let skippable : RollPrefix.Row := ⟨futureReport,none⟩
  let critical : RollPrefix.Row := ⟨LogEntry.codec.encode amendment,some (amendmentBody,replacement)⟩
  let [found] ← IO.ofExcept (RollPrefix.project [skippable,critical])
    | throw (IO.userError "expected one credential replacement after the skippable row")
  unless found.position == 1 && found.entry.id == amendment.id do
    throw (IO.userError "skipped row changed the position or ID of the credential replacement")
  let verify := RollAmendment.verify 1 c.code c.auth.rowKeys
  let _ ← IO.ofExcept (verify found)
  let futureAmendment := {critical with raw := LogEntry.codec.encode {amendment with version := 2}}
  let [changed] ← IO.ofExcept (RollPrefix.project [skippable,futureAmendment])
    | throw (IO.userError "expected the versioned critical entry at its log position")
  refused (verify changed) "row.unknown-critical"

  let currentReport : RollPrefix.Row := ⟨reportWire,none⟩
  for rows in [[critical,critical], [critical,futureAmendment], [currentReport,currentReport], [skippable,skippable],
      [skippable,currentReport], [currentReport,skippable]] do
    refused (RollPrefix.project rows) "row.duplicate"

end CurveRows
