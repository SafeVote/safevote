import SafeVote.Format2.OpenInputValue
import SafeVote.Format2.OpenProductLists
import SafeVote.Format2.OpenDerivedContests
import SafeVote.Format2.OpenRowPart

/-! Identify the input product for a mix unit with the product of its
source ballots' contributions from the same verified canvass. -/
namespace SafeVote.Format2.OpenDecrypt
open Profile OpenColumnProduct

variable {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}
  {v : Lifecycle.Checked d code base}

theorem unit_skip {unit p} (src : MixInput.UnitSource v unit p) {target}
    (missing : target ∉ unit.contests) (x j : Nat) : inputValue x target j p = 1 := by
  have absent : position target p = none := (position_none_iff (by
    simp [MixInput.Prepared.shapes, OpenTally.layout])).mpr (src.contests ▸ missing)
  simp [inputValue, absent]

theorem unit_source_product {unit p} (src : MixInput.UnitSource v unit p)
    (valid : ∀ t ∈ p.contests, t ∈ d.election.contests)
    {c : Definition.Contest} (hc : c ∈ d.election.contests) {parts}
    (collect : SumInput.collect v c.shape.id = .ok parts)
    (missing : c.shape.id ∉ unit.contests → ∀ b ∈ unit.ballots,
      SumInput.participates v c.shape.id b.ref = false)
    (x j : Nat) (hj : j < c.shape.columns) :
    inputValue x c.shape.id j p = product (fun b => ballotValue x j c.shape parts b.ref) unit.ballots := by
  cases pos : position c.shape.id p with
  | none =>
    have absent := (position_none_iff (by simp [MixInput.Prepared.shapes, OpenTally.layout])).mp pos
    rw [src.contests] at absent
    rw [unit_skip src absent]
    exact (product_ones (fun b hb => ballot_absent collect (missing absent b hb) x j)).symm
  | some i =>
    obtain ⟨chosen, contests, shapes, source⟩ := src.matrix
    have inUnit : ∀ t ∈ chosen, t.contest ∈ d.election.contests := by
      intro t ht
      exact valid _ (contests ▸ List.mem_map_of_mem ht)
    have atId := position_some_at pos
    rw [shapes] at atId
    cases atI : chosen[i]? with
    | none => simp [List.getElem?_map, atI] at atId
    | some s =>
      have id : s.shape.id = c.shape.id := by simpa [List.getElem?_map, atI] using atId
      have same := contest_eq_of_id d (inUnit s (List.mem_of_getElem? atI)) hc id
      have shape : s.shape = c.shape := congrArg Definition.Contest.shape same
      have reads := s.collected
      rw [same] at reads
      have sameParts := Except.ok.inj (reads.symm.trans collect)
      simp only [inputValue, pos, mixLayout_eq contests, rowProduct]
      symm
      apply product_rel _ _ source
      intro b _ cells _ built
      have eq := row_part inUnit built atI x j (shape ▸ hj)
      simpa only [shape, sameParts] using eq.symm

end SafeVote.Format2.OpenDecrypt
