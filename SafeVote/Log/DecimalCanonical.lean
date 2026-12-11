import SafeVote.Log.Text

/-! Accepted ASCII decimals are exactly the printer's spelling at their value. -/
namespace SafeVote.Log
open Profile (Bytes)

private theorem single_digit : ∀ (b : UInt8), 48 ≤ b → b ≤ 57 →
    decimal (b.toNat - 48) = (⟨#[b]⟩ : Bytes) := by decide

private theorem append_digit (n : Nat) (b : UInt8) (hn : 0 < n) (lo : 48 ≤ b) (hi : b ≤ 57) :
    (decimal (n*10 + (b.toNat - 48))).data.toList =
      (decimal n).data.toList ++ [b] := by
  have lt : b.toNat - 48 < 10 := by change b.toNat ≤ 57 at hi; omega
  have nz : 10 ≤ n * 10 + (b.toNat - 48) := by omega
  have quot : (n * 10 + (b.toNat - 48)) / 10 = n := by omega
  have remd : (n * 10 + (b.toNat - 48)) % 10 = b.toNat - 48 := by omega
  change ((n * 10 + (b.toNat - 48)).repr.toUTF8).data.toList = _
  rw [Nat.repr_eq_repr_append_repr nz, quot, remd, String.toUTF8_eq_toByteArray, String.toByteArray_append]
  have eqD := single_digit b lo hi
  change (b.toNat - 48).repr.toByteArray = _ at eqD
  rw [eqD]
  simp [decimal]

private def step (n : Nat) (c : UInt8) := n * 10 + (c.toNat - 48)

private theorem fold_digits (xs : List UInt8) (n : Nat) (hn : 0 < n)
    (valid : ∀ c ∈ xs, 48 ≤ c ∧ c ≤ 57) :
    (decimal (xs.foldl step n)).data.toList = (decimal n).data.toList ++ xs := by
  induction xs generalizing n with
  | nil => simp
  | cons c xs ih =>
    obtain ⟨lo,hi⟩ := valid c (by simp)
    have pos : 0 < step n c := by unfold step; omega
    rw [List.foldl_cons, ih _ pos (by simp_all), step, append_digit n c hn lo hi]
    simp

theorem readDecimal_canonical {b : Bytes} {n : Nat} (ok : readDecimal b = some n) :
    decimal n = b := by
  unfold readDecimal at ok
  split at ok
  · contradiction
  rename_i guards
  simp only [Bool.or_eq_true, Bool.not_eq_true'] at guards
  dsimp only at ok
  split at ok <;> try contradiction
  cases ok
  have all : b.data.all (fun c => decide (48 ≤ c) && decide (c ≤ 57)) = true := by
    cases h : b.data.all (fun c => decide (48 ≤ c) && decide (c ≤ 57)) with
    | true => rfl
    | false => exact False.elim (guards (Or.inr h))
  rw [← Array.all_toList, List.all_eq_true] at all
  simp only [Bool.and_eq_true, decide_eq_true_eq] at all
  rcases b with ⟨⟨xs⟩⟩
  rw [← Array.foldl_toList]; change decimal (xs.foldl step 0) = _
  apply ByteArray.ext
  apply Array.toList_inj.mp
  change (decimal (xs.foldl step 0)).data.toList = xs
  cases xs with
  | nil => exact False.elim (guards (Or.inl (Or.inl (Or.inl rfl))))
  | cons c xs =>
    have valid : ∀ x ∈ c :: xs, 48 ≤ x ∧ x ≤ 57 := by
      exact all
    obtain ⟨lo, hi⟩ := valid c (by simp)
    cases xs with
    | nil => simpa [step] using congrArg (fun b : Bytes => b.data.toList) (single_digit c lo hi)
    | cons x xs =>
      have h : c ≠ 48 := by
        intro eq
        subst c
        exact guards (Or.inl (Or.inr (by rfl)))
      have pos : 0 < c.toNat - 48 := by
        change 48 ≤ c.toNat at lo
        have ne : c.toNat ≠ 48 := fun eq => h (UInt8.toNat_inj.mp eq)
        omega
      rw [List.foldl_cons]
      simp only [step, Nat.zero_mul, Nat.zero_add]
      change (decimal ((x :: xs).foldl step (c.toNat - 48))).data.toList = _
      rw [fold_digits _ _ pos (by intros; exact valid _ (by simp_all)),
          single_digit c lo hi]
      rfl

end SafeVote.Log
