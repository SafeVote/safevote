import SafeVote.Format2.Dispute
import SafeVote.Format2.AmendedTally

/-! # A saved admission against one amended tally

Selection is the canvass decision for the whole ballot. A selected ballot
can still have no surviving contest parts after amendments. -/
namespace SafeVote.Format2.AmendedDispute
open Profile

inductive Ballot where
  | outsideClose | slotConflict | selected | excluded
  deriving DecidableEq, Repr

structure Finding where
  history : Dispute.History
  ballot : Ballot
  firstDifference : Option Nat
  deriving DecidableEq, Repr

private def receipt (rows : List AmendedScan.Receipt) (position : Nat) (tracker : Digest)
    (revision : UInt64) : Check Unit := do
  let [r] := rows.filter (fun r => r.position == position) | throw "row.missing"
  require (r.tracker == tracker && r.header.revision == revision) "row.missing"

/-- Compare only the original entries before voting close. Every amendment
    in their shared prefix must have the same signed body and successor
    definition. The final history can contain later amendments. -/
def verify (pin code : Digest) (position : Nat) (tracker : Digest) (revision : UInt64)
    (admission final : Bytes) : Check Finding := do
  let input ← AdmissionWire.read admission
  let admitted ← AdmissionReport.verify .test pin code input
  let view ← AmendedTally.read .test pin code final
  let rules := view.base.admission.rules
  require (input.rules.locked == rules.locked) "log.definition-conflict"
  receipt admitted.receipts position tracker revision
  let n := view.closed.certified.voting.body.size.toNat
  let voting := rules.entries.take n
  let compared := Dispute.compareHistory input.rules.entries voting
  let shared := match compared.2 with
    | none => input.rules.changes
    | some i => input.rules.changes.take
        (admitted.timeline.view.changes.takeWhile (fun change => change.position < i)).length
  require (shared == rules.changes.take shared.length) "log.amendment-conflict"
  let ballot ← if position ≥ n then pure Ballot.outsideClose
    else if Dispute.slotConflict input.rules.entries voting position compared then
      pure Ballot.slotConflict
    else do
      receipt view.closed.audit.receipts position tracker revision
      pure <| if view.closed.selected.any (fun b => b.position == position &&
        b.tracker == tracker && b.header.revision == revision) then .selected else .excluded
  return ⟨compared.1, ballot, compared.2⟩

end SafeVote.Format2.AmendedDispute
