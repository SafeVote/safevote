import SafeVote.Format2.Receipt
import SafeVote.Format2.OpenTallyWire

/-! Look up a private receipt in a fully verified SVU1 tally. The receipt
    identifies an original admission. Its status follows the counted set
    at the close, and the reported checkpoint covers the entire open tally. -/
namespace SafeVote.Format2.OpenReceipt
open Profile

def maxBytes := 36 + OpenTallyWire.maxBytes

def render {pin code x} (view : OpenTally.View pin code x)
    (tracker : Digest) (revision : UInt64) : String :=
  let closed := view.closed.verified
  let unknown := closed.votingUnknown ++ closed.canvassUnknown ++
    view.tally.sums.results.flatMap Tally.Result.unknown ++
    view.tally.reports.flatMap WitnessedReports.SignedCount.unknown
  Receipt.report view.tally.anchored.log.checkpoint
    (Receipt.status (Disposition.ballots closed) tracker revision) unknown

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let q ← Receipt.requestBounded maxBytes definitionPin electionCode input
  let ⟨_,view⟩ ← OpenTallyWire.read q.pin q.code q.record
  return render view q.tracker q.revision

/-- Every successful lookup uses the supplied selector and a complete open
    recount under both pins. Receipt.signed_outcome relates a matched status
    on this closed view to the signed admission and counted-set membership. -/
theorem check_ok {mode : UInt32} {definitionPin electionCode input : Bytes} {out : String}
    (ok : check mode definitionPin electionCode input = .ok out) :
    mode = 0 ∧ ∃ (q : Receipt.Request) (x : OpenTally.Input), ∃ view : OpenTally.View q.pin q.code x,
      Receipt.requestBounded maxBytes definitionPin electionCode input = .ok q ∧
      OpenTallyWire.read q.pin q.code q.record = .ok ⟨x,view⟩ ∧
      out = render view q.tracker q.revision := by
  unfold check at ok
  obtain ⟨_, test, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨q, selected, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨⟨x,view⟩, parsed, ok⟩ := Profile.Checked.bind_ok.mp ok
  exact ⟨eq_of_beq (Profile.Checked.require_ok.mp test), q, x, view,
    selected, parsed, (Profile.Checked.pure_ok.mp ok).symm⟩

@[export safevote_lean_open_receipt_v1]
def reply (mode : UInt32) (input : Bytes) : String :=
  DefinitionReport.respondBounded maxBytes check mode input

end SafeVote.Format2.OpenReceipt
