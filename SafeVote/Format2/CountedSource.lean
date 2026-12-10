import SafeVote.Format2.SignedSource
import SafeVote.Format2.GroupPartition
import SafeVote.Format2.TallySound

/-! # Signed ballot evidence for each published group -/

namespace SafeVote.Format2
open Profile Cbor

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin code : Digest}
  {raw : Bytes} {d : Definition.Checked caps mode pin raw} {base : Lifecycle.Input}
  {v : Lifecycle.Checked d code base} {c : SumInput.Contribution}

/-- Every contribution used by a reported group has a checked source
    at the same position in the final witnessed log as at canvass. -/
theorem Tally.GroupEvidence.signed_input {x : TallyLog.Input} {t : Tally.Checked v x}
    {ri gi : Nat} {out : Tally.Result} {reported : SumGroups.Group × List Nat}
    (e : Tally.GroupEvidence t ri gi out reported)
    (inside : c ∈ e.verified.grouped.inputs.filter (fun a => reported.1.cells.contains a.cell)) :
    SumInput.SignedAt v out.contest c ∧
    (x.entries base)[c.ballot.position]? =
      (base.snapshot.rows.map RollPrefix.Row.raw)[c.ballot.position]? ∧
    c.ballot ∈ v.counted := by
  have mem := (List.mem_filter.mp inside).1
  have src := e.verified.grouped.source mem
  obtain ⟨i, _, _, _, _, atBallot, _⟩ := src
  obtain ⟨_, _, atRow, _⟩ := v.ballot_at atBallot
  refine ⟨?_, ?_, ?_⟩
  · rw [congrArg Tally.Result.contest e.result_eq]
    exact (e.verified.grouped.source mem).signed
  · rw [TallyLog.Input.entries, List.getElem?_append_left]
    simpa using (List.getElem?_eq_some_iff.mp atRow).1
  · have selected := List.mem_map_of_mem (f := SumInput.Contribution.ballot) mem
    rw [e.verified.grouped.ordered] at selected
    exact (List.mem_filter.mp selected).1

end SafeVote.Format2
