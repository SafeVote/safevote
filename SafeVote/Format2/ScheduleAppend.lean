import SafeVote.Format2.ScheduleReview
import SafeVote.Format2.Reissue

/-! A candidate type distinct from ballots and credential replacements. Propose
    only after authenticating both record-authority signatures. Confirmation
    incorporates the actual recorder's signature and performs full SVA1 replay. -/
namespace SafeVote.Format2.ScheduleAppend
open Profile
open Lean (Json toJson)

def next (x : AdmissionWire.Input) (entry body definition note : Bytes) : AdmissionWire.Input :=
  let rules := { x.rules with
    note
    entries := x.rules.entries ++ [entry]
    changes := x.rules.changes ++ [(body, definition)] }
  { x with rules, rows := x.rows ++ [⟨entry, none⟩] }

theorem preserved (v : AdmissionReport.Checked .test pin code x)
    (r : Recording.Witnessed v entry (next x entry body definition note))
    (read : AdmissionWire.read r.history = .ok y) :
    y.roll = x.roll ∧ y.ballots = x.ballots ∧ y.rows = x.rows ++ [⟨entry, none⟩] ∧
    y.rules.entries = x.rules.entries ++ [entry] ∧
    y.rules.changes = x.rules.changes ++ [(body, definition)] := by
  cases Except.ok.inj (read.symm.trans r.exactBytes)
  exact ⟨rfl,rfl,rfl,rfl,rfl⟩

def check (definitionPin electionCode input : Bytes) (propose : Bool) : Check String := do
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let limit := Reissue.maxBytes propose
  require (input.size ≤ limit) "limits.exceeded"
  let ((prior, body, definition, note), _) ← (Reissue.parse propose).run {input, remaining := limit}
  let x ← AdmissionWire.read prior
  let v ← AdmissionReport.verify .test pin code x
  -- First installation only. Earlier scheduled amendments must have their
  -- own durable installation evidence before they can authorize another.
  let _ ← AdmissionWindow.fromChecked v
  require (x.rules.entries.length < 256) "limits.exceeded"
  let entry ← DefinitionAmendment.entryFor code body
  let auth := v.timeline.start.checked.election.authorities
  let priorEpoch := v.timeline.view.current
  match valid : Authorities.validate auth with
  | .error e => throw e
  | .ok () =>
    let change ← DefinitionTimeline.advance auth valid code priorEpoch v.timeline.view.ids.length
      entry body definition
    let (opens, oldClose, newClose, _) ← ScheduleReview.closingExtension
      priorEpoch.checked.value change.current.checked.value change.signed.body.evidence
    let row := LogEntry.codec.encode entry
    let head := v.timeline.checkpoint.checkpoint
    -- Three extra frames. The note replaces the earlier note in the SVD1.
    require (prior.size - x.rules.note.size + note.size + row.size + body.size +
      definition.size + 12 ≤ DefinitionWire.maxBytes) "limits.exceeded"
    let (root, field, bytes) ← if propose then do
        let text ← Submission.proposalFor x row head
        pure (head.root, "checkpoint", text)
      else do
        let recorded ← Recording.confirm v row (next x row body definition note) rfl
        pure (recorded.replay.timeline.checkpoint.checkpoint.root, "history", recorded.history)
    let some encoded := String.fromUTF8? (Log.base64 bytes) | throw "invalid-wire"
    return (Json.mkObj [("position",toJson head.size), ("root", toJson (Hash.Sha256.Hex.encode root)),
      ("opens",toJson opens.toNat), ("oldCloses",toJson oldClose.toNat),
      ("closes",toJson newClose.toNat), (field,toJson encoded)]).compress

end SafeVote.Format2.ScheduleAppend
