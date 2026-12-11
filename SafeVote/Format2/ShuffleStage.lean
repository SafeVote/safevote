import SafeVote.Format2.ShuffleBatch
import SafeVote.Format2.ShuffleRefresh

/-! # From batch equations to one permutation of the encoded rows -/
namespace SafeVote.Format2.ShuffleBatch
open Profile ShuffleMatrix ShuffleOpening ShuffleRefresh

abbrev Cells (n w : Nat) := Fin n → Fin w → Cell

def rows (a : Cells n w) : Rows :=
  (List.finRange n).map fun i => (List.finRange w).map (a i)

/-- One pair of challenge/response matrices for the entire stage. The two
    coordinates at a given column share the same vector of mask coefficients. -/
structure ColumnRelations (key : Nat) (input output : Cells n w) (u v : Matrix n m)
    (masks : Fin w → Fin m → Scalar) : Prop where
  before : ∀ i j, Canonical (input i j)
  after : ∀ i j, Canonical (output i j)
  pad : ∀ j, Relations g (fun i => num (input i j).1) (fun i => num (output i j).1)
      u v (masks j)
  data : ∀ j, Relations key (fun i => num (input i j).2) (fun i => num (output i j).2)
      u v (masks j)

private theorem aligned_map {r : α → β → Prop} {x : γ → α} {y : γ → β}
    (xs : List γ) (h : ∀ i, r (x i) (y i)) : Aligned r (xs.map x) (xs.map y) := by
  induction xs with
  | nil => exact .nil
  | cons i _ ih => exact .cons (h i) ih

/-- The row index is selected once from the coefficient matrix. Column masks
    can differ, even within a row. The conclusion relates the actual bytes. -/
theorem stage_of_columns {u v : Matrix n m} {r : Matrix m n} (inv : RightInverse u r)
    {input output : Cells n w} {masks : Fin w → Fin m → Scalar} {key : Nat}
    (hk : member key = true) (evidence : ColumnRelations key input output u v masks)
    (π : Fin n → Fin n) (perm : (List.finRange n).Perm ((List.finRange n).map π))
    (selected : ∀ i k, compose v r k (π i) = indicator k i) :
    Stage key (rows input) (rows output) := by
  have order := perm.map (fun i => (List.finRange w).map (input i))
  rw [List.map_map] at order
  refine stage_of_extracted hk order (aligned_map _ fun i => aligned_map _ fun j => ?_)
  refine ⟨evidence.before (π i) j, evidence.after i j, ?_⟩
  exact recover_cell inv hk (fun k => (evidence.before k j).2.2.1)
    (fun k => (evidence.before k j).2.2.2) (fun k => (evidence.after k j).2.2.1)
    (fun k => (evidence.after k j).2.2.2) (evidence.pad j) (evidence.data j)
    (π i) i (selected i)

end SafeVote.Format2.ShuffleBatch
