import SafeVote.Format2.OpenAggregateProduct

namespace SafeVote.Format2.OpenDecrypt

variable {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}
    {v : Lifecycle.Checked d code base}

/-- The opened value of this ballot's collected contest part, with the
    multiplicative identity for a ballot that contributes no part. -/
def ballotValue (x j : Nat) (shape : ContestShape) (parts : List SumInput.Contribution)
    (b : Canvass.Ballot) : Nat :=
  ((parts.find? (fun c => c.ballot == b)).map (fun c => partValue x j shape c.part)).getD 1

theorem ballot_present {shape : ContestShape} {parts c}
    (collected : SumInput.collect v shape.id = .ok parts) (inside : c ∈ parts) (x j : Nat) :
    ballotValue x j shape parts c.ballot = partValue x j shape c.part := by
  have sub := (List.filter_sublist (l := v.counted) (p := SumInput.participates v shape.id)).map
    Canvass.Ballot.handle
  rw [← (SumInput.collect_ok collected).1] at sub
  have distinct : (parts.map (fun p => p.ballot.handle)).Nodup := by
    simpa only [List.map_map, Function.comp_def] using v.no_duplicates.sublist sub
  unfold ballotValue
  cases found : parts.find? (fun p => p.ballot == c.ballot) with
  | none => simpa using List.find?_eq_none.mp found c inside
  | some p =>
    have same : p.ballot = c.ballot := eq_of_beq (List.find?_some (p := fun p : SumInput.Contribution => p.ballot == c.ballot) found)
    obtain ⟨n, hn, rfl⟩ := List.mem_iff_getElem.mp (List.mem_of_find?_eq_some found)
    obtain ⟨m, hm, rfl⟩ := List.mem_iff_getElem.mp inside
    have ix : n < (parts.map (fun p => p.ballot.handle)).length := by simpa using hn
    have iy : m < (parts.map (fun p => p.ballot.handle)).length := by simpa using hm
    have eq : n = m := distinct.getElem_inj (hi := ix) (hj := iy) |>.mp (by
      simpa only [List.getElem_map] using congrArg Canvass.Ballot.handle same)
    cases eq
    rfl

theorem ballot_absent {shape : ContestShape} {parts b}
    (collected : SumInput.collect v shape.id = .ok parts)
    (missing : SumInput.participates v shape.id b = false) (x j : Nat) :
    ballotValue x j shape parts b = 1 := by
  have absent : parts.find? (fun c => c.ballot == b) = none := by
    apply List.find?_eq_none.mpr
    intro c hc named
    have hit := List.mem_map_of_mem (f := SumInput.Contribution.ballot) hc
    rw [(SumInput.collect_ok collected).1, eq_of_beq named] at hit
    exact Bool.noConfusion (missing.symm.trans (List.mem_filter.mp hit).2)
  simp [ballotValue, absent]

end SafeVote.Format2.OpenDecrypt
