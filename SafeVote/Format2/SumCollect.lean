import SafeVote.Format2.SumInput

/-! # The collected ballot parts of a verified sum contest -/

namespace SafeVote.Format2.SumInput
open Profile Cbor SumGroups

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin code : Digest}
  {raw : Bytes} {d : Definition.Checked caps mode pin raw} {x : Lifecycle.Input}
  {v : Lifecycle.Checked d code x} {id : Token} {groups : List Group}

/-- Order and multiplicity are preserved, including the empty case. -/
theorem Checked.ordered (s : Checked v id groups) :
    s.inputs.map Contribution.ballot = v.counted.filter (participates v id) :=
  (collect_ok s.derived).1

theorem Checked.source (s : Checked v id groups) {c : Contribution} (inside : c ∈ s.inputs) :
    Source v id c :=
  (collect_ok s.derived).2 c inside

/-- Uniqueness is by handle. Distinct handles may have identical part bytes. -/
theorem Checked.no_duplicates (s : Checked v id groups) :
    (s.inputs.map (fun c => c.ballot.handle)).Nodup := by
  have sub := (List.filter_sublist (l := v.counted) (p := participates v id)).map Canvass.Ballot.handle
  rw [← s.ordered] at sub
  simpa [List.map_map, Function.comp_def] using v.no_duplicates.sublist sub

theorem Checked.ballot_iff (s : Checked v id groups) (b : Canvass.Ballot) :
    b ∈ s.inputs.map Contribution.ballot ↔
      b.handle ∈ Lifecycle.handles v.admitted ∧
      Canvass.Last (fun a => a.handle == b.handle) (v.record.ballots.filter v.eligible) b ∧
      participates v id b = true := by
  rw [s.ordered, List.mem_filter, v.counted_iff_last, and_assoc]

end SafeVote.Format2.SumInput
