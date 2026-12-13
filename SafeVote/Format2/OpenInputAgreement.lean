import SafeVote.Format2.OpenBatchProduct
import SafeVote.Format2.OpenGroupCover
import SafeVote.Format2.OpenUnitsProduct

/-! The two count paths read the same inputs. The last theorem separates
that fact from soundness of the shuffle and decryption proofs. -/
namespace SafeVote.Format2.OpenDecrypt
open Profile OpenColumnProduct OpenTally OpenTotals

variable {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}
    {v : Lifecycle.Checked d code base} {plan : List MixInput.Prepared}

/-- Every contributing ballot occurs exactly once across the initial mix
matrices for the contest. This step needs no cryptographic assumptions. -/
theorem same_inputs (derived : MixInput.derive v = .ok plan)
    {c : Definition.Contest} (hc : c ∈ MixInput.openContests d) {parts}
    (collected : SumInput.collect v c.shape.id = .ok parts) (x j : Nat) (hj : j < c.shape.columns) :
    product (inputValue x c.shape.id j) plan =
      product (fun a => partValue x j c.shape a.part) parts := by
  have valid := derived_contests derived
  obtain ⟨batches,rfl,groups⟩ := MixInput.derive_source derived
  let total := product (fun a => partValue x j c.shape a.part) parts
  have small : total < p := by
    unfold total
    cases parts with
    | nil => exact one_lt_p
    | cons => exact mul_lt ..
  have cover := group_product_if d hc small
  rw [← List.flatMap_id,product_flatMap]
  refine Eq.trans ?_ cover
  symm
  apply product_rel _ _ groups
  intro group _ batch member source
  exact (batch_product source (fun p hp => valid p (List.mem_flatten.mpr ⟨batch,member,hp⟩))
    (List.mem_filter.mp hc).1 collected x j hj).symm

/-- Conditional agreement before comparison, for any number of voters.
The exponent is a mathematical witness shared by both decryption relations.
No prior equality of counts, product preservation, or matching input sets
is assumed. -/
theorem comparison {state row} (verified : Tally.Verified v state row)
    (hc : verified.grouped.contest ∈ MixInput.openContests d)
    (derived : MixInput.derive v = .ok plan) {supplied units}
    (checked : Units v plan supplied units) {body : CountPath.OpenBody}
    (opened : Recounted body verified.grouped.contest.shape.id
      verified.grouped.contest.shape.columns units)
    {x : Nat} (joint : v.admitted.result.keys.joint = power g x)
    (sound : SoundUnits v x plan supplied units)
    (masks : ∀ j < verified.grouped.contest.shape.columns,
      GroupMasks x j verified.signed.body.groups verified.grouped.outputs) :
    ∃ result, OpenCrossCheck.verify opened.totals.columns
      (Tally.result verified.signed.body verified.unknown) = .ok result := by
  apply (accepted_iff_preserved verified opened).2
  intro j hj cells trace
  have id : verified.grouped.contest.shape.id = verified.signed.body.contestId :=
    by have h := List.find?_some verified.grouped.declared; exact eq_of_beq h
  have collected : SumInput.collect v verified.grouped.contest.shape.id = .ok verified.grouped.inputs :=
    by rw [id]; exact verified.grouped.derived
  rw [units_product checked joint sound trace, sum_product verified x j hj (masks j hj)]
  exact same_inputs derived hc collected x j hj

end SafeVote.Format2.OpenDecrypt
