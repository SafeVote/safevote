import SafeVote.Format2.ShuffleBatch

/-! # Comparing two concrete openings of the permutation commitments

The matrix V R extracted from a spanning family of t3 equations determines
an opening for every weighted product of the same commitments. A conflicting
opening obtained from another fork is an explicit binding failure. -/
namespace SafeVote.Format2.ShuffleBatch
open Profile ShuffleMatrix

abbrev Vector (n : Nat) := Fin n → Scalar

def applyWeights (a : Matrix n m) (x : Vector m) : Vector n :=
  fun i => dot (a i) x

def reveal (h : Fin n → Nat) (mask : Scalar) (weights : Vector n) :=
  mul (power g mask.val) (multiExp h weights)

/-- Binding is tested only for the two particular openings produced by the
    extractor. This does not assume injectivity of a commitment function. -/
structure Conflict (h : Fin n → Nat) (point : Nat) (s t : Scalar) (x y : Vector n) : Prop where
  left : point = reveal h s x
  right : point = reveal h t y
  different : x ≠ y

def maskAt (masks : Vector m) (r : Matrix m n) (x : Vector n) : Scalar :=
  dot (fun i => dot masks (col r i)) x

theorem weighted_opening {u v : Matrix n m} {r : Matrix m n} (inv : RightInverse u r)
    {c h : Fin n → Nat} (hc : ∀ i, member (c i) = true) (hh : ∀ i, member (h i) = true)
    {masks : Vector m} (forks : Relations g c h u v masks) (x : Vector n) :
    multiExp c x = reveal h (maskAt masks r x) (applyWeights (compose v r) x) := by
  have columns := funext (recover_at inv g_member hc hh forks)
  rw [columns, multiExp_mul, multiExp_power g g_member]
  unfold col
  rw [multiExp_dot h hh]
  rfl

/-- With x = 1 the t1 relation gives row sums of one. With x a fresh batch,
    the t3 relation gives the weights used in its product chain. -/
theorem weights_or_conflict {u v : Matrix n m} {r : Matrix m n} (inv : RightInverse u r)
    {c h : Fin n → Nat} (hc : ∀ i, member (c i) = true) (hh : ∀ i, member (h i) = true)
    {masks : Vector m} (forks : Relations g c h u v masks)
    {s : Scalar} {x y : Vector n} (opened : multiExp c x = reveal h s y) :
    applyWeights (compose v r) x = y ∨
      Conflict h (multiExp c x) (maskAt masks r x) s (applyWeights (compose v r) x) y := by
  by_cases eq : applyWeights (compose v r) x = y
  · exact .inl eq
  · exact .inr ⟨weighted_opening inv hc hh forks x, opened, eq⟩

end SafeVote.Format2.ShuffleBatch
