import SafeVote.Format2.ShuffleStage
import SafeVote.Format2.ShuffleWeights
import SafeVote.Format2.ShufflePermutation
import SafeVote.Format2.ShuffleProduct

/-! # Algebraic extraction for the integer shuffle

Inputs are the equations extracted from a family of forks. We keep the
exceptional outcomes in the conclusion. In particular, even full rank
does not turn a product test on sampled batches into a polynomial identity.
The theorem does not generate forks or estimate their probability. -/
namespace SafeVote.Format2.ShuffleBatch
open Profile ShuffleMatrix ShuffleOpening ShuffleProduct
open ShufflePermutation (product)

local instance : NeZero q := ⟨Nat.ne_of_gt q_pos⟩

def entries (v : Vector n) := ((List.finRange n).map v).map Fin.val

private theorem prod_val (xs : List Scalar) : xs.prod.val = (xs.map Fin.val).prod % q := by
  induction xs with
  | nil => rfl
  | cons x xs ih =>
    simp only [List.prod_cons, List.map_cons, Fin.val_mul, ih, Nat.mul_mod_mod]

theorem product_val (v : Vector n) : (product v).val = (entries v).prod % q :=
  prod_val _

/-- tLink and t2 for a single challenge. The weights are the same
    coefficients used for t3 and every ciphertext column in t4. -/
structure EndCheck (h₀ : Nat) (x y : Vector n) where
  links : List Link
  last : Nat
  mask : Nat
  weights : links.map Link.weight = entries y
  chain : Chain h₀ links last
  endpoint : last = opening h₀ mask (product x).val

def EndCheck.conflict {h₀ : Nat} {x y : Vector n} (e : EndCheck h₀ x y) : Prop :=
  Collision h₀ e.last (combinedMask e.links % q) (product y).val
    (e.mask % q) (product x).val

theorem end_product {h₀ : Nat} {x y : Vector n} (hh : member h₀ = true) (e : EndCheck h₀ x y)
    (bound : ¬ e.conflict) : product y = product x := by
  apply Fin.ext
  rw [product_val, product_val, ← e.weights]
  exact product_of_binding hh e.chain (by rw [← product_val]; exact e.endpoint)
    (by rw [e.weights, ← product_val, ← product_val]; exact bound)

/-- For this particular matrix a failing product identity was missed by
    every sampled vector. No assertion about the probability of this event. -/
def Missed (a : Matrix n n) (u : Matrix n m) : Prop :=
  (∀ j, product (applyWeights a (col u j)) = product (col u j)) ∧
  ∃ x, product (applyWeights a x) ≠ product x

def ones : Vector n := fun _ => 1

/-- The challenges must span the scalar space, witnessed by r. The other
    inputs are subgroup checks and extracted t1, t3, t4, tLink and t2 relations.
    We exclude only collisions between the explicitly computed pairs of openings
    and a missed product test for the particular matrix computed below. -/
theorem extract_stage {u v : Matrix n m} {r : Matrix m n} (inv : RightInverse u r)
    {input output : Cells n w} {key h₀ : Nat} (hk : member key = true) (hfirst : member h₀ = true)
    {c h : Fin n → Nat} (hc : ∀ i, member (c i) = true) (hh : ∀ i, member (h i) = true)
    {s : Scalar} (sum : multiExp c ones = reveal h s ones)
    {masks : Vector m} (weighted : Relations g c h u v masks)
    {privateMasks : Fin w → Vector m} (columns : ColumnRelations key input output u v privateMasks)
    (ends : ∀ j, EndCheck h₀ (col u j) (col v j))
    (sumBound : ¬ Conflict h (multiExp c ones) (maskAt masks r ones) s
      (applyWeights (compose v r) ones) ones)
    (batchBound : ∀ j, ¬ Conflict h (multiExp c (col u j)) (maskAt masks r (col u j)) (masks j)
      (applyWeights (compose v r) (col u j)) (col v j))
    (endBound : ∀ j, ¬ (ends j).conflict)
    (hit : ¬ Missed (compose v r) u) :
    Stage key (rows input) (rows output) := by
  have unit := (weights_or_conflict inv hc hh weighted sum).resolve_right sumBound
  have sampled (j : Fin m) : product (applyWeights (compose v r) (col u j)) = product (col u j) := by
    have repr : multiExp c (col u j) = reveal h (masks j) (col v j) := weighted j
    rw [(weights_or_conflict inv hc hh weighted repr).resolve_right (batchBound j)]
    exact end_product hfirst (ends j) (endBound j)
  have preserves (x : Vector n) : product (applyWeights (compose v r) x) = product x := by
    apply Classical.byContradiction
    intro bad
    exact hit ⟨sampled,x,bad⟩
  obtain ⟨π,inj,entry,perm,_⟩ := ShufflePermutation.permutation_of_products
    (M := compose v r) (fun i => congrFun unit i) preserves
  refine stage_of_columns inv hk columns π perm.symm ?_
  intro i k
  rw [entry, indicator, indicator]
  by_cases hki : k = i
  · subst k; simp
  · have hne : π i ≠ π k := fun eq => hki (inj _ _ eq.symm)
    simp [hki,hne]

end SafeVote.Format2.ShuffleBatch
