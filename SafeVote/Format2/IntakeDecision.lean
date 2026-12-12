import SafeVote.Format2.IntakeEvidence
import SafeVote.Format2.IntakePhase
import SafeVote.Format2.VerifiedWindow
import SafeVote.Format2.Submission
import SafeVote.Format2.AmendedCanvass

/-! Replay a fresh submission in the unamended test profile. The supplied time
    is an observation by the intake. The checkpoint authenticates the log state.
    Neither can establish the accuracy of the intake's clock. -/
namespace SafeVote.Format2.IntakeDecision
open Profile

inductive Observation where
  | checkpoint (note : Bytes)
  | canvass (record : Bytes)

structure Position where
  lock : Nat
  close : Option Nat
  size : Nat

/-- Check the actual witnessed history. The validation base is the locked
    electorate for an early submission, the active head during voting, or
    the exact prefix preceding the signed voting close for a late one. -/
def position {pin code : Digest} {x : AdmissionWire.Input}
    (v : AdmissionReport.Checked .test pin code x false) (seen : Observation) :
    Check Position := do
  let lock := v.timeline.ceremony.entries.length
  match seen with
  | .checkpoint note =>
    if note == x.rules.note then
      return ⟨lock, none, x.rules.entries.length⟩
    let n ← IntakeEvidence.beforeLock pin code x.rules note
    return ⟨lock, none, n⟩
  | .canvass record =>
    let c ← AmendedCanvass.read record
    let signed ← AmendedCanvass.verify .test pin code c
    let close := signed.schedule.voting.position
    let entries := c.admission.rules.entries
    require (x.rules.entries.length == close && entries.take close == x.rules.entries)
      "log.root"
    return ⟨lock, some close, entries.length⟩

def gate (p : Position) (w : AdmissionWindow.Window) (arrival : UInt64) : Check Unit := do
  IntakePhase.check p.lock p.close p.size
  AdmissionWindow.checkTime w arrival

theorem gate_ok {p : Position} {w : AdmissionWindow.Window} {t : UInt64} :
    gate p w t = .ok () ↔ p.lock < p.size ∧ (∀ c, p.close = some c → p.size ≤ c) ∧
      w.opens ≤ t ∧ t < w.closes := by
  rw [← AdmissionWindow.checkTime_ok]
  have phase := @IntakePhase.pass_iff p.lock p.size p.close
  unfold gate
  cases h : IntakePhase.check p.lock p.close p.size <;>
    simp [h, Bind.bind, Except.bind] at phase ⊢ <;> grind

structure Result where
  subject : Digest
  observed : Position
  refusal : Option String

/-- The ballot must pass the same admission checks at the validation base
    even when its timing alone will keep it out of the log. -/
def check (pin code : Digest) (base packet : Bytes) (seen : Observation)
    (arrival : UInt64) : Check Result := do
  let x ← AdmissionWire.read base
  let v ← AdmissionReport.verify .test pin code x
  let w ← AdmissionWindow.fromChecked v
  let s ← SubmissionWire.read packet
  let _ ← Submission.validate v s
  let p ← position v seen
  match gate p w arrival with
  | .ok _ => return ⟨s.decoded.id, p, none⟩
  | .error why =>
    unless why == "intake.not-open" || why == "intake.closed" do throw why
    return ⟨s.decoded.id, p, some why⟩

end SafeVote.Format2.IntakeDecision
