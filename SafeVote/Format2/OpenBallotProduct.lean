import SafeVote.Format2.OpenBallotValue
import SafeVote.Format2.MixInputSource

/-! A mix group can contain ballots for several contests. For a given
contest only its own collected parts contribute to the column product. -/
namespace SafeVote.Format2.OpenDecrypt
open Profile OpenColumnProduct

private theorem filtered_product {α : Type} (xs : List α) (f : α → Nat)
    (group contest : α → Bool) (includes : ∀ b, contest b = true → group b = true)
    (absent : ∀ b, contest b = false → f b = 1) :
    product f (xs.filter group) = product f (xs.filter contest) := by
  induction xs with
  | nil => rfl
  | cons b bs ih =>
    cases hc : contest b with
    | true =>
      simp only [List.filter_cons, includes b hc, hc, ite_true, product,
        List.map_cons, List.foldr_cons] at ih ⊢
      rw [ih]
    | false =>
      cases hg : group b with
      | false => simpa [List.filter_cons, hc, hg] using ih
      | true =>
        have bound : product f (bs.filter contest) < p := by
          cases bs.filter contest with
          | nil => exact one_lt_p
          | cons => exact mul_lt ..
        simp only [List.filter_cons, hg, hc, ite_true, Bool.false_eq_true, ite_false]
        change mul (f b) (product f (bs.filter group)) = _
        rw [absent b hc, ih, one_mul bound]

variable {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}
    {v : Lifecycle.Checked d code base}

theorem ballot_product {c : Definition.Contest} {parts : List SumInput.Contribution}
    (collected : SumInput.collect v c.shape.id = .ok parts) {group : Cbor.Token}
    (here : c.shape.id ∈ MixInput.groupIds (MixInput.openContests d) group) (x j : Nat) :
    product (ballotValue x j c.shape parts)
        (v.counted.filter (MixInput.takesPart v (MixInput.groupIds (MixInput.openContests d) group))) =
      product (fun a => partValue x j c.shape a.part) parts := by
  rw [filtered_product v.counted (ballotValue x j c.shape parts)
    (MixInput.takesPart v (MixInput.groupIds (MixInput.openContests d) group))
    (SumInput.participates v c.shape.id)
    (fun _ yes => List.any_eq_true.mpr ⟨c.shape.id, here, yes⟩)
    (fun _ missing => ballot_absent collected missing x j), ← (SumInput.collect_ok collected).1]
  unfold product
  rw [List.map_map]
  exact congrArg (List.foldr mul 1) (List.map_congr_left
    (fun _ inside => ballot_present collected inside x j))

end SafeVote.Format2.OpenDecrypt
