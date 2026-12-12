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

/-- A returned report is the aggregate projection of the closed election
    authenticated by the same pins and SVU1 reader as the command line. -/
theorem check_ok {mode : UInt32} {definitionPin electionCode input : Bytes} {out : String}
    (ok : check mode definitionPin electionCode input = .ok out) :
    mode = 0 ∧ ∃ pin code x, ∃ view : OpenTally.View pin code x,
      DefinitionReport.digest definitionPin = .ok pin ∧
      DefinitionReport.digest electionCode = .ok code ∧
      OpenTallyWire.read pin code input = .ok ⟨x,view⟩ ∧ out = render view := by
  unfold check at ok
  obtain ⟨_, test, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨pin, pinned, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨code, election, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨⟨x,view⟩, parsed, ok⟩ := Profile.Checked.bind_ok.mp ok
  exact ⟨eq_of_beq (Profile.Checked.require_ok.mp test), pin, code, x, view,
    pinned, election, parsed, (Profile.Checked.pure_ok.mp ok).symm⟩

@[export safevote_lean_open_tally_v1]
def reply (mode : UInt32) (input : Bytes) : String :=
  DefinitionReport.respondBounded OpenTallyWire.maxBytes check mode input

end SafeVote.Format2.OpenTallyReport
