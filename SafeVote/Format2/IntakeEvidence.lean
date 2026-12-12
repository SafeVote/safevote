import SafeVote.Format2.DefinitionTimeline

/-! A pre-lock observation has its own signed checkpoint. Authenticate its
    witnesses under the independently pinned definition, then reproduce its
    root from the exact history covered by the later signed lock checkpoint. -/
namespace SafeVote.Format2.IntakeEvidence
open Profile

private def rows (locked : DefinitionWire.Input) : List RollPrefix.Row :=
  locked.entries.map fun raw => ⟨raw, none⟩

/-- Return the size of the witnessed prefix immediately preceding the lock.
    Positions start at zero, so this is also the position of the lock. -/
def beforeLock (pin code : Digest) (locked : DefinitionWire.Input) (note : Bytes) : Check Nat := do
  let timeline ← DefinitionTimeline.verifyRows .test pin code locked (rows locked)
  let position := timeline.ceremony.entries.length
  require (locked.entries.length == position + 1) "lock.order"
  let earlier ← timeline.start.checked.election.authorities.trust.verify note
  require (earlier.checkpoint.size == position &&
    Log.mth (locked.entries.take position) == earlier.checkpoint.root) "log.root"
  return position

/-- The returned position is the authenticated lock slot. Both checkpoints
    use the same witness policy. The earlier root covers exactly the supplied
    rows preceding the lock, and the later root covers those rows and the lock. -/
theorem beforeLock_ok {pin code : Digest} {locked : DefinitionWire.Input} {note : Bytes}
    {position : Nat} (ok : beforeLock pin code locked note = .ok position) :
    ∃ (t : DefinitionTimeline.Result .test) (earlier : Log.Verified),
      DefinitionTimeline.Pins pin code locked (locked.entries.map fun raw => ⟨raw, none⟩) t ∧
      t.ceremony.entries.length = position ∧ locked.entries.length = position + 1 ∧
      t.start.checked.election.authorities.trust.verify note = .ok earlier ∧
      earlier.checkpoint.size = position ∧
      Log.mth (locked.entries.take position) = earlier.checkpoint.root ∧
      Log.mth locked.entries = t.checkpoint.checkpoint.root := by
  unfold beforeLock at ok
  obtain ⟨t, timeline, rest⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, atEnd, rest⟩ := Checked.bind_ok.mp rest
  obtain ⟨earlier, signedNote, rest⟩ := Checked.bind_ok.mp rest
  obtain ⟨_, matched, returned⟩ := Checked.bind_ok.mp rest
  obtain rfl := (Checked.pure_ok.mp returned).symm
  have pins := DefinitionTimeline.verifyRows_pins timeline
  have same := Bool.and_eq_true_iff.mp (Checked.require_ok.mp matched)
  exact ⟨t, earlier, pins, rfl, beq_iff_eq.mp (Checked.require_ok.mp atEnd), signedNote,
    beq_iff_eq.mp same.1, beq_iff_eq.mp same.2, pins.entries ▸ pins.root⟩

end SafeVote.Format2.IntakeEvidence
