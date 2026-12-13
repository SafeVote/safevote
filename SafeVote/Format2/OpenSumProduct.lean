import SafeVote.Format2.OpenAggregateProduct
import SafeVote.Format2.OpenProductLists
import SafeVote.Format2.GroupPartition

/-! Multiplying the checked sum groups' decrypted aggregate column yields
the product of that column over the original counted contributions. -/
namespace SafeVote.Format2.OpenDecrypt
open Profile OpenColumnProduct

/-- The signed factors for each checked group recombine to the mask on its
aggregate ciphertext in column `j`, for the same mathematical exponent `x`. -/
def GroupMasks (x j : Nat) (groups : List CountRow.Group) (outputs : List (List Cipher)) : Prop :=
  ∀ group columns, (group, columns) ∈ groups.zip outputs →
    ∀ ct, columns[j]? = some ct →
      int4096.recombine (int4096.weights (SumShares.indices group.shares))
        ((SumShares.factors group.shares).filterMap (·[j]?)) = power ct.a x

theorem product_perm {α : Type} (f : α → Nat) {xs ys : List α} (h : xs.Perm ys) :
    product f xs = product f ys := by
  induction h with
  | nil => rfl
  | cons _ _ ih => exact congrArg (mul _) ih
  | swap =>
    change mul _ (mul _ _) = mul _ (mul _ _)
    rw [← mul_assoc, mul_comm (f _) (f _), mul_assoc]
  | trans _ _ ih₁ ih₂ => exact ih₁.trans ih₂

private theorem grouped_product {x j : Nat} {shape : ContestShape}
    (hj : j < shape.columns) (inputs : List SumInput.Contribution)
    (groups : List CountRow.Group) (outputs : List (List Cipher))
    (checked : SumInput.Products shape inputs (groups.map CountRow.Group.group) outputs)
    (masks : GroupMasks x j groups outputs) :
    OpenAgreement.publicProduct j groups outputs =
      product (partValue x j shape) (groups.flatMap fun group => SumInput.parts inputs group.group) := by
  induction groups generalizing outputs with
  | nil => rfl
  | cons group rest ih =>
    cases checked with
    | cons size agg tail =>
      obtain ⟨ct, atCol, value⟩ := aggregate_product agg hj x
      have head := masks _ _ (List.Mem.head _) _ atCol
      have other : GroupMasks x j rest _ := fun g cs h => masks g cs (.tail _ h)
      change mul (OpenAgreement.unmasked j group _) (OpenAgreement.publicProduct j rest _) =
        product _ (_ ++ _)
      rw [product_append, ih _ tail other]
      simp only [OpenAgreement.unmasked, atCol, head]
      exact congrArg (fun a => mul a _) value

/-- The authenticated partition covers each contribution once, including
repeated part bytes. Empty partitions have product one on both sides. -/
theorem sum_product {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}
    {v : Lifecycle.Checked d code base} {state row} (verified : Tally.Verified v state row)
    (x j : Nat) (hj : j < verified.grouped.contest.shape.columns)
    (masks : GroupMasks x j verified.signed.body.groups verified.grouped.outputs) :
    OpenAgreement.publicProduct j verified.signed.body.groups verified.grouped.outputs =
      product (fun c => partValue x j verified.grouped.contest.shape c.part) verified.grouped.inputs := by
  rw [grouped_product hj _ _ _ verified.grouped.products masks]
  have perm := verified.grouped.parts_perm
  rw [List.flatMap_map] at perm
  simpa only [product, List.map_map, Function.comp_def] using
    product_perm (partValue x j verified.grouped.contest.shape) perm

end SafeVote.Format2.OpenDecrypt
