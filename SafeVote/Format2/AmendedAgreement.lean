import SafeVote.Format2.AmendedTally

/-! # Agreement between two witnessed amended tallies

Compare two independently replayed SVX1 records under identical external
pins and mode. Include the signed amendment bodies and successor definitions
in voting agreement. Witness signatures may differ. The caller must still
establish source independence and freshness. -/
namespace SafeVote.Format2.AmendedAgreement
open Profile AmendedTally
variable {mode : Definition.Mode} {pin code : Digest}
  {left right : View mode pin code}

def throughVoting (v : View mode pin code) : List Bytes :=
  (v.base.admission.rows.take (v.closed.schedule.voting.position + 1)).map RollPrefix.Row.raw

def throughCanvass (v : View mode pin code) : List Bytes :=
  v.base.admission.rows.map RollPrefix.Row.raw

theorem throughCanvass_eq (v : View mode pin code) :
    throughCanvass v =
      (v.base.lifecycle.snapshot.rows.take (v.closed.schedule.canvass.position + 1)).map
        RollPrefix.Row.raw := by
  rw [v.closed.certified.positioned.2.1, List.take_length]
  rfl

structure Matches (left right : View mode pin code) : Prop where
  definition : left.base.admission.rules.locked = right.base.admission.rules.locked
  votingEntries : throughVoting left = throughVoting right
  votingBody : left.closed.schedule.voting.body = right.closed.schedule.voting.body
  amendments : left.base.admission.rules.changes = right.base.admission.rules.changes
  canvassEntries : throughCanvass left = throughCanvass right
  canvassBody : left.closed.schedule.canvass.body = right.closed.schedule.canvass.body
  tallyEntries : left.suffix.entries left.base.lifecycle = right.suffix.entries right.base.lifecycle

def verify (left right : View mode pin code) : Check (PLift (Matches left right)) :=
  Agreement.compareWith (left.base.admission.rules.locked = right.base.admission.rules.locked)
    (throughVoting left = throughVoting right ∧
      left.closed.schedule.voting.body = right.closed.schedule.voting.body ∧
      left.base.admission.rules.changes = right.base.admission.rules.changes)
    (throughCanvass left = throughCanvass right ∧
      left.closed.schedule.canvass.body = right.closed.schedule.canvass.body)
    (left.suffix.entries left.base.lifecycle = right.suffix.entries right.base.lifecycle)
    fun d v c t => ⟨d, v.1, v.2.1, v.2.2, c.1, c.2, t⟩

theorem agrees_iff (left right : View mode pin code) :
    (∃ proof, verify left right = .ok proof) ↔ Matches left right := by
  constructor
  · rintro ⟨proof, _⟩
    exact proof.down
  · intro m
    refine ⟨⟨m⟩, ?_⟩
    unfold verify Agreement.compareWith
    rw [dite_eq_left m.definition, dite_eq_left ⟨m.votingEntries, m.votingBody, m.amendments⟩,
      dite_eq_left ⟨m.canvassEntries, m.canvassBody⟩, dite_eq_left m.tallyEntries]

/-- Swapping two verified packets preserves the first conflicting boundary.
    Malformed packets instead fail during the two independent replays. -/
theorem verify_error_symm (left right : View mode pin code) (reason : String) :
    verify left right = .error reason ↔ verify right left = .error reason := by
  unfold verify
  rw [Agreement.compareWith_error_iff, Agreement.compareWith_error_iff]
  simp only [eq_comm]

theorem Matches.closes (m : Matches left right) :
    left.closed.certified.voting.body = right.closed.certified.voting.body ∧
    left.closed.certified.canvass.body = right.closed.certified.canvass.body :=
  ⟨Agreement.sameBody left.closed.certified.voting.bound right.closed.certified.voting.bound
     m.votingBody,
   Agreement.sameBody left.closed.certified.canvass.bound right.closed.certified.canvass.bound
     m.canvassBody⟩

/-- Agreement implies identical witnessed sizes and roots at both checkpoints
    without assuming collision resistance or identical signature lines. -/
theorem Matches.checkpoints (m : Matches left right) :
    let a := left.closed.audit.timeline.checkpoint.checkpoint
    let b := right.closed.audit.timeline.checkpoint.checkpoint
    let x := left.tally.anchored.log.checkpoint
    let y := right.tally.anchored.log.checkpoint
    a.size = b.size ∧ a.root = b.root ∧ x.size = y.size ∧ x.root = y.root := by
  dsimp only
  have l := DefinitionTimeline.verifyRows_pins left.closed.audit.replayed
  have r := DefinitionTimeline.verifyRows_pins right.closed.audit.replayed
  have same := m.canvassEntries
  unfold throughCanvass at same
  rw [← l.length, ← r.length, ← l.root, ← r.root,
    ← left.tally.anchored.size, ← right.tally.anchored.size,
    ← left.tally.anchored.root, ← right.tally.anchored.root, same, m.tallyEntries]
  simpa using congrArg List.length same

def compareWith (render : ∀ {m p c}, View m p c → View m p c → String)
    (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode ≤ 1) "invalid-arguments"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let (a,b) ← TallyReport.pair DefinitionWire.maxBytes input
  let kind := if mode == 0 then Definition.Mode.test else Definition.Mode.live
  let left ← AmendedTally.read kind pin code a
  let right ← AmendedTally.read kind pin code b
  let _ ← verify left right
  return render left right

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String :=
  compareWith (fun left _ =>
    let final := left.tally.anchored.log.checkpoint
    s!"agreed {Hash.Sha256.Hex.encode final.root} {final.size}") mode definitionPin electionCode input

@[export safevote_lean_amended_agreement_v1]
def reply (mode : UInt32) (input : Bytes) : String :=
  TallyReport.respondPair DefinitionWire.maxBytes check mode input

end SafeVote.Format2.AmendedAgreement
