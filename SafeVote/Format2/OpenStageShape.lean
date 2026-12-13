import SafeVote.Format2.OpenDecrypt
import SafeVote.Format2.OpenRangePosition

/-! Match each final ciphertext chunk to the signed ballot body at the same position. -/
namespace SafeVote.Format2.OpenDecrypt
open Profile OpenTotals

def finalStage {a code root keys} (u : UnitEvidence a code root keys) : OpenRow.SuppliedStage :=
  match u with
  | .unit (stage := stage) .. | .ranges (stage := stage) .. => stage

private theorem ranges_end {a code root keys stage layout headers ci start reports bodies}
    (checked : OpenRanges.Ranges a code root keys stage layout headers ci start reports bodies) :
    ci + bodies.length = stage.chunks.size := by
  induction checked with
  | done ended => simpa using ended
  | cons _ _ _ ih => simp only [List.length_cons]; omega

/-- Both opening transports require one report for every final-stage chunk. -/
theorem stage_size {a code root keys} (u : UnitEvidence a code root keys) :
    (finalStage u).chunks.size = u.opened.bodies.size := by
  cases u with
  | unit ids opened =>
    have ok := opened.plaintext
    unfold OpenPlaintext.checkBodies at ok
    iterate 2 obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨_, shape, _⟩ := Checked.bind_ok.mp ok
    exact (eq_of_beq (Bool.and_eq_true_iff.mp (Checked.require_ok.mp shape)).2).symm
  | ranges ids opened => simpa [finalStage,UnitEvidence.opened] using (ranges_end opened.checked).symm

/-- Matching positions carry exactly one signed ballot for each ciphertext row. -/
theorem chunk_size {a code root keys} (u : UnitEvidence a code root keys) {k : Nat}
    {rows : Array WriteInOpening.Row} {b : BallotsRow.Body}
    (atRows : (finalStage u).chunks[k]? = some rows) (atBody : u.opened.bodies[k]? = some b) :
    rows.size = b.ballots.val.length := by
  cases u with
  | unit ids opened => exact OpenPlaintext.chunk_length opened.plaintext atRows atBody
  | ranges ids opened =>
    obtain ⟨_, checked⟩ := opened.range_at atBody
    obtain ⟨signed, _, rfl⟩ := checked.report
    have same := Option.some.inj (signed.located.symm.trans atRows)
    simpa [same] using (congrArg List.length signed.audited).symm

end SafeVote.Format2.OpenDecrypt
