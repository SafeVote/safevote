import SafeVote.Format2.OpenTallyWire
import SafeVote.Format2.DefinitionReport
import Lean.Data.Json

/-! Public totals from an authenticated SVU1 election. The verifier checks
    all sum and open counts. This report presents the open contests only. -/
namespace SafeVote.Format2.OpenTallyReport
open Profile
open Lean (Json toJson)

private def contest (body : CountPath.OpenBody) : Json :=
  Json.mkObj [("id", toJson body.contestId.val),
    ("totals", toJson (body.totals.val.map UInt64.toNat)),
    ("writeIns", toJson (body.writeIns.val.map fun (name,votes) =>
      Json.mkObj [("name", toJson name.val), ("votes", toJson votes.toNat)]))]

/-- Report only the aggregate signed counts checked against both the
    shuffled rows and the independent mark sums. -/
def render {pin code x} (view : OpenTally.View pin code x) : String :=
  (Json.mkObj [("counted", toJson view.closed.verified.counted.length),
    ("contests", toJson (view.tally.reports.map fun r => contest r.signed.body))]).compress

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let ⟨_,view⟩ ← OpenTallyWire.read pin code input
  return render view

end SafeVote.Format2.OpenTallyReport
