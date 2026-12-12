import SafeVote.Profile.Interpolation
import SafeVote.Profile.Prime

/-! Relate the sum of bit-valued field elements to the integer ballot limit. -/
namespace SafeVote.Shared

open SafeVote.Profile

private theorem bit_sum_le {q : Nat} [NeZero q] (indices : List Nat) (f : Nat → Fin q)
    (bits : ∀ j ∈ indices, f j = 0 ∨ f j = 1) :
    (indices.map fun j => (f j).val).sum ≤ indices.length := by
  induction indices with
  | nil => simp
  | cons j js ih =>
    have tail := ih (fun k hk => bits k (List.mem_cons_of_mem j hk))
    have head : (f j).val ≤ 1 := by
      rcases bits j (.head _) with zero | one
      · simp [zero]
      · rw [one]
        exact Nat.mod_le ..
    simp only [List.map_cons,List.sum_cons,List.length_cons]
    omega

/-- Summing fewer than q bits in Fin q gives their exact ordinary count. -/
theorem count_exact {q : Nat} [NeZero q] (indices : List Nat) (f : Nat → Fin q)
    (bits : ∀ j ∈ indices, f j = 0 ∨ f j = 1) (short : indices.length < q) :
    (Interpolation.total f indices).val = (indices.map fun j => (f j).val).sum := by
  induction indices with
  | nil => rfl
  | cons j js ih =>
    have tail := ih (fun k hk => bits k (List.mem_cons_of_mem j hk))
      (Nat.lt_trans (Nat.lt_succ_self _) short)
    have bound := Nat.lt_of_le_of_lt (bit_sum_le (j :: js) f bits) short
    simp only [List.map_cons,List.sum_cons] at bound ⊢
    rw [Interpolation.total,Fin.val_add,tail,Nat.mod_eq_of_lt bound]

/-- A checked sum of marks and slack equal to the declared limit bounds the marks. -/
theorem limit_sound {q : Nat} [NeZero q] (marks slack : List Nat) (f : Nat → Fin q) (limit : Nat)
    (bits : ∀ j ∈ marks ++ slack, f j = 0 ∨ f j = 1)
    (short : (marks ++ slack).length < q) (bound : limit < q)
    (totalEq : Interpolation.total f (marks ++ slack) = Fin.ofNat q limit) :
    (marks.map fun j => (f j).val).sum ≤ limit := by
  have h := count_exact (marks ++ slack) f bits short
  rw [totalEq,Fin.val_ofNat,Nat.mod_eq_of_lt bound,List.map_append,List.sum_append] at h
  omega

/-- The multiplication check over a prime modulus admits exactly the two bits. -/
theorem bit_of_product_zero {q : Nat} [NeZero q] (prime : Prime q) (a : Fin q)
    (product : a * (a - 1) = 0) : a = 0 ∨ a = 1 := by
  have divisible : q ∣ a.val * (a - 1).val := Nat.dvd_of_mod_eq_zero (congrArg Fin.val product)
  have residueZero (x : Fin q) (divides : q ∣ x.val) : x = 0 := by
    apply Fin.ext
    exact (Nat.mod_eq_of_lt x.isLt).symm.trans (Nat.mod_eq_zero_of_dvd divides)
  rcases prime.dvd_mul divisible with left | right
  · exact .inl (residueZero a left)
  · have h := residueZero (a - 1) right
    right
    grind

end SafeVote.Shared
