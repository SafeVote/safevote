import SafeVote.Format2.ShuffleMatrix

/-! # Characterizing the permutation in a shuffle exponent matrix

For the integer suite, a square linear map with unit row sums must permute
coordinates if it preserves the product of coordinates for all batch vectors.
The product hypothesis ranges over the scalar field; establishing it from
challenge transcripts belongs to the extractor. -/
namespace SafeVote.Format2.ShufflePermutation
open Profile Lean.Grind

local instance : NeZero q := ⟨Nat.ne_of_gt q_pos⟩
abbrev Scalar := ShuffleMatrix.Scalar
abbrev Vector (n : Nat) := Fin n → Scalar
abbrev Matrix (n : Nat) := Fin n → Vector n

private theorem one_ne : (1 : Scalar) ≠ 0 := by
  intro h
  have h' := congrArg Fin.val h
  change 1 % q = 0 % q at h'
  rw [Nat.mod_eq_of_lt one_lt_q, Nat.zero_mod] at h'
  contradiction

private theorem two_ne : (2 : Scalar) ≠ 0 := by
  intro h
  have h' := congrArg Fin.val h
  change 2 % q = 0 % q at h'
  have hi := q_large
  rw [Nat.mod_eq_of_lt (show 2 < q by omega), Nat.zero_mod] at h'
  contradiction

private theorem inverse_exists {a : Scalar} (nz : a ≠ 0) : ∃ b : Scalar, a * b = 1 := by
  refine ⟨Fin.ofNat q (Nat.powMod a.val (q-2) q), Fin.ext ?_⟩
  have pos : 0 < a.val := Nat.pos_of_ne_zero fun h => nz (Fin.ext (by simpa using h))
  rw [Fin.val_mul, Fin.val_ofNat, Nat.mul_mod_mod]
  exact (q_inverse a.val pos a.isLt).trans (Nat.mod_eq_of_lt one_lt_q).symm

private theorem mul_nonzero {a b : Scalar} (ha : a ≠ 0) (hb : b ≠ 0) : a * b ≠ 0 := by
  obtain ⟨c, hc⟩ := inverse_exists ha
  intro h
  apply hb
  calc b = (a*c)*b := by rw [hc, Semiring.one_mul]
       _ = c*(a*b) := by grind
       _ = 0 := by rw [h, Semiring.mul_zero]

/-- Batch product in the same coordinate order as the matrix dot product. -/
def product (v : Vector n) : Scalar := ((List.finRange n).map v).prod

private theorem nonzero_factors {v : α → Scalar} {xs : List α}
    (nz : ∀ i ∈ xs, v i ≠ 0) : (xs.map v).prod ≠ 0 := by
  induction xs with
  | nil => exact one_ne
  | cons i xs ih => exact mul_nonzero (nz _ (.head _)) (ih fun j hj => nz j (.tail _ hj))

private theorem zero_factor {v : α → Scalar} {i : α} {xs : List α} (hi : i ∈ xs) (h : v i = 0) :
    (xs.map v).prod = 0 := by
  induction xs with
  | nil => cases hi
  | cons j xs ih =>
    rcases List.mem_cons.mp hi with rfl | hi
    · rw [List.map_cons, List.prod_cons, h, Semiring.zero_mul]
    · rw [List.map_cons, List.prod_cons, ih hi, Semiring.mul_zero]

private theorem indices_nodup (n : Nat) : (List.finRange n).Nodup := by
  apply List.nodup_iff_eq_of_getElem_eq.mpr
  intro i j hi hj eq
  simpa using congrArg Fin.val eq

private theorem perm_of_cover {xs ys : List (Fin n)} (distinct : xs.Nodup) (cover : xs ⊆ ys)
    (size : xs.length = ys.length) : xs.Perm ys := by
  induction xs generalizing ys with
  | nil => cases ys <;> simp_all
  | cons x xs ih =>
    have hx := cover (List.mem_cons_self ..)
    have tail := List.nodup_cons.mp distinct
    apply (List.cons_perm_iff_perm_erase).mpr
    refine ⟨hx, ih tail.2 ?_ ?_⟩
    · intro i hi
      have ne : i ≠ x := fun eq => tail.1 (eq ▸ hi)
      exact (List.mem_erase_of_ne ne).mpr (cover (.tail _ hi))
    · rw [List.length_erase_of_mem hx, ← size, List.length_cons, Nat.add_sub_cancel]


def applyMatrix (M : Matrix n) (v : Vector n) (i : Fin n) : Scalar :=
  ShuffleMatrix.dot (M i) v

private def ones : Vector n := fun _ => 1

private def spike (j : Fin n) (a : Scalar) : Vector n := fun k => if k = j then a else 0

private theorem dot_add (u v w : Vector n) :
    ShuffleMatrix.dot u (fun i => v i + w i) = ShuffleMatrix.dot u v + ShuffleMatrix.dot u w := by
  induction n with
  | zero => rfl
  | succ n ih => rw [ShuffleMatrix.dot_succ, ShuffleMatrix.dot_succ u v, ShuffleMatrix.dot_succ u w, ih]; grind

private theorem dot_zero (u : Vector n) : ShuffleMatrix.dot u (fun _ => 0) = 0 := by
  induction n with
  | zero => rfl
  | succ n ih => rw [ShuffleMatrix.dot_succ, ih]; grind

private theorem zero_dot (u : Vector n) : ShuffleMatrix.dot (fun _ => 0) u = 0 := by
  induction n with
  | zero => rfl
  | succ n ih => rw [ShuffleMatrix.dot_succ, ih]; grind

private theorem dot_spike (u : Vector n) (j : Fin n) (a : Scalar) :
    ShuffleMatrix.dot u (spike j a) = u j * a := by
  induction n with
  | zero => exact Fin.elim0 j
  | succ n ih =>
    refine Fin.cases ?_ (fun k => ?_) j
    · rw [ShuffleMatrix.dot_succ]
      simp only [spike, ↓reduceIte, Fin.succ_ne_zero, dot_zero, Semiring.add_zero]
    · rw [ShuffleMatrix.dot_succ]
      have tail : (fun i : Fin n => spike k.succ a i.succ) = spike k a := by
        funext i; simp [spike]
      rw [tail, ih]
      simp only [spike, Ne.symm (Fin.succ_ne_zero k), ↓reduceIte]; grind

private theorem rejects_zero {M : Matrix n}
    (preserves : ∀ v, product (applyMatrix M v) = product v) (v : Vector n)
    (nz : ∀ i, v i ≠ 0) (i : Fin n) : applyMatrix M v i ≠ 0 := by
  intro zero
  have hp := zero_factor (List.mem_finRange i) zero
  exact nonzero_factors (fun k (_ : k ∈ List.finRange n) => nz k) ((preserves v).symm.trans hp)

/-- A nonzero entry `a` annihilates its row on the all-ones vector with its
    column changed to `1 - a⁻¹`. Product preservation forces that input to be zero. -/
private theorem binary {M : Matrix n} (unit : ∀ i, applyMatrix M ones i = 1)
    (preserves : ∀ v, product (applyMatrix M v) = product v) (i j : Fin n) :
    M i j = 0 ∨ M i j = 1 := by
  by_cases zero : M i j = 0
  · exact .inl zero
  apply Or.inr
  obtain ⟨b, hinv⟩ := inverse_exists zero
  apply Classical.byContradiction
  intro other
  let v : Vector n := fun k => ones k + spike j (-b) k
  have good (k : Fin n) : v k ≠ 0 := by
    by_cases hk : k = j
    · simp only [v, ones, spike, hk, ↓reduceIte]
      intro eq; apply other
      have hb : b = 1 := by grind
      rwa [hb, Semiring.mul_one] at hinv
    · simpa [v, ones, spike, hk, Semiring.add_zero] using one_ne
  have bad : applyMatrix M v i = 0 := by
    change ShuffleMatrix.dot (M i) (fun k => ones k + spike j (-b) k) = 0
    rw [dot_add, dot_spike, ← applyMatrix, unit]
    grind
  exact rejects_zero preserves v good i bad

/-- Two selected columns would annihilate the row if they were changed from
    one to two and minus one. These are both nonzero in the integer suite. -/
private theorem one_per_row {M : Matrix n} (unit : ∀ i, applyMatrix M ones i = 1)
    (preserves : ∀ v, product (applyMatrix M v) = product v)
    (i j k : Fin n) (hj : M i j = 1) (hk : M i k = 1) : j = k := by
  apply Classical.byContradiction
  intro distinct
  let v : Vector n := fun l => (ones l + spike j 1 l) + spike k (-2) l
  have good (l : Fin n) : v l ≠ 0 := by
    by_cases left : l = j
    · simp only [v, ones, spike, left, ↓reduceIte, distinct]
      intro eq
      exact two_ne (by grind)
    · by_cases right : l = k
      · simp only [v, ones, spike, ite_eq_right left, ite_eq_left right]
        intro eq
        exact one_ne (by grind)
      · simpa only [v, ones, spike, ite_eq_right left, ite_eq_right right, Semiring.add_zero] using one_ne
  have bad : applyMatrix M v i = 0 := by
    change ShuffleMatrix.dot (M i) (fun l => (ones l + spike j 1 l) + spike k (-2) l) = 0
    rw [dot_add, dot_add, dot_spike, dot_spike, ← applyMatrix, unit, hj, hk]
    grind
  exact rejects_zero preserves v good i bad

private theorem dot_comm (u v : Vector n) : ShuffleMatrix.dot u v = ShuffleMatrix.dot v u := by
  induction n with
  | zero => rfl
  | succ n ih => rw [ShuffleMatrix.dot_succ, ShuffleMatrix.dot_succ v, ih]; grind

/-- The selector uses each coordinate exactly once. Each matrix row is the indicator
    of its selected column; acting on any input vector returns that coordinate. -/
private theorem permuted_coordinates {M : Matrix n}
    (unit : ∀ i, applyMatrix M (fun _ => 1) i = 1)
    (preserves : ∀ v, product (applyMatrix M v) = product v) :
    ∃ select : Fin n → Fin n,
      ((List.finRange n).map select).Perm (List.finRange n) ∧
      (∀ i j, M i j = if j = select i then 1 else 0) ∧
      ∀ v i, applyMatrix M v i = v (select i) := by
  have chooses (i : Fin n) : ∃ j, M i j = 1 := by
    apply Classical.byContradiction
    intro no
    have empty : M i = fun _ => 0 := by
      funext j
      exact (binary unit preserves i j).resolve_right (fun h => no ⟨j,h⟩)
    have row := unit i
    rw [applyMatrix, empty, zero_dot] at row
    exact one_ne row.symm
  let select (i : Fin n) := Classical.choose (chooses i)
  have chosen (i : Fin n) : M i (select i) = 1 := Classical.choose_spec (chooses i)
  have entries (i j : Fin n) : M i j = if j = select i then 1 else 0 := by
    by_cases atColumn : j = select i
    · simpa only [atColumn, ↓reduceIte] using chosen i
    · simp only [atColumn, ↓reduceIte]
      exact (binary unit preserves i j).resolve_right fun h =>
        atColumn (one_per_row unit preserves i j _ h (chosen i))
  have action (v : Vector n) (i : Fin n) : applyMatrix M v i = v (select i) := by
    have row : M i = spike (select i) 1 := funext (entries i)
    rw [applyMatrix, row, dot_comm, dot_spike, Semiring.mul_one]
  refine ⟨select, ?_, entries, action⟩
  apply List.Perm.symm
  apply perm_of_cover (indices_nodup n) _ (by simp)
  -- Zeroing a column missed by all rows would leave every output coordinate equal to one.
  intro j _
  apply Classical.byContradiction
  intro missed
  let v : Vector n := fun l => if l = j then 0 else 1
  have nz (i : Fin n) : applyMatrix M v i ≠ 0 := by
    have ne : select i ≠ j := fun h => missed (List.mem_map.mpr ⟨i, List.mem_finRange _, h⟩)
    simpa only [action, v, ne, ↓reduceIte] using one_ne
  have zero : product v = 0 := zero_factor (List.mem_finRange j) (by simp [v])
  exact nonzero_factors (fun i (_ : i ∈ List.finRange n) => nz i) ((preserves v).trans zero)


/-- Unit row sums and preservation of every batch product force an actual
    permutation matrix over the integer suite's scalar field. -/
theorem permutation_of_products {M : Matrix n}
    (unit : ∀ i, applyMatrix M (fun _ => 1) i = 1)
    (preserves : ∀ v, product (applyMatrix M v) = product v) :
    ∃ select : Fin n → Fin n,
      (∀ i j, select i = select j → i = j) ∧
      (∀ i j, M i j = ShuffleMatrix.indicator j (select i)) ∧
      ((List.finRange n).map select).Perm (List.finRange n) ∧
      ∀ v i, applyMatrix M v i = v (select i) := by
  obtain ⟨select, perm, entries, action⟩ := permuted_coordinates unit preserves
  refine ⟨select, ?_, ?_, perm, action⟩
  · intro i j eq
    have h := perm.symm.nodup (indices_nodup n)
    have hi : i.val < ((List.finRange n).map select).length := by simp
    have hj : j.val < ((List.finRange n).map select).length := by simp
    exact Fin.ext (h.eq_of_getElem_eq hi hj (by simpa using eq))
  · intro i j
    rw [entries, ShuffleMatrix.indicator]
    split
    · exact Fin.ext (Nat.mod_eq_of_lt one_lt_q)
    · rfl

end SafeVote.Format2.ShufflePermutation
