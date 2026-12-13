import SafeVote.Format2.OpenAssignment
import SafeVote.Format2.OpenBallotProduct
import SafeVote.Format2.OpenSumProduct
import SafeVote.Format2.OpenUnitSource

/-! Multiply the verified input columns across all the units in one mix group.
The assignment accounts for merged units and for counted ballots whose
style omits the particular contest. -/
namespace SafeVote.Format2.OpenDecrypt
open Profile OpenColumnProduct

variable {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}
  {v : Lifecycle.Checked d code base}

theorem batch_product {group plans} (src : MixInput.GroupSource v group plans)
    (valid : ∀ p ∈ plans, ∀ t ∈ p.contests, t ∈ d.election.contests)
    {c : Definition.Contest} (hc : c ∈ d.election.contests) {parts}
    (collected : SumInput.collect v c.shape.id = .ok parts)
    (x j : Nat) (hj : j < c.shape.columns) :
    product (inputValue x c.shape.id j) plans =
      if c.shape.id ∈ MixInput.groupIds (MixInput.openContests d) group then
        product (fun a => partValue x j c.shape a.part) parts else 1 := by
  obtain ⟨units, assigned, perm, aligned⟩ := src.source
  split
  next here =>
    let value := ballotValue x j c.shape parts
    let onBallot := fun b : MixUnits.Ballot Canvass.Ballot => value b.ref
    have paired := product_rel (fun u => product onBallot u.ballots)
      (inputValue x c.shape.id j) aligned (fun u hu p hp source =>
        (unit_source_product source (valid p hp) hc collected ((assignment assigned hu).2 here)
          x j hj).symm)
    rw [← paired, ← product_flatMap units MixUnits.Unit.ballots onBallot]
    have ordered := product_perm value perm
    simp only [product, List.map_map, Function.comp_def] at ordered
    exact ordered.trans (ballot_product collected here x j)
  next missing =>
    have paired := product_rel (fun _ => 1) (inputValue x c.shape.id j) aligned
      (fun u hu _ _ source => (unit_skip source
        (fun inside => missing ((assignment assigned hu).1 inside)) x j).symm)
    exact paired.symm.trans (product_ones (fun _ _ => rfl))

end SafeVote.Format2.OpenDecrypt
