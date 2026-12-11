import SafeVote.Profile.Scalar256

/-! # Selecting a scalar by index equality

Compare all 64 bits using fixed shifts and arithmetic, then combine all
32 bytes with the same mask. The proofs characterize the bytes
and values selected, without a timing claim. -/

namespace SafeVote.Profile.Scalar256

/-- A nonzero difference or its unsigned negation has the high bit set. -/
private def eqBit (i j : UInt64) : UInt8 :=
  let d := i ^^^ j
  (1 : UInt8) - ((d ||| (0 - d)) >>> 63).toUInt8

private theorem eqBit_eq (i j : UInt64) :
    (eqBit i j).toNat = if i = j then 1 else 0 := by
  split
  next h => simp [eqBit, h]
  next h =>
    let d := i ^^^ j
    have nz : d.toNat ≠ 0 := by
      intro e
      exact h (UInt64.xor_eq_zero_iff.mp (UInt64.toNat_inj.mp e))
    have lo : d.toNat ≤ (d ||| (0 - d)).toNat := by
      rw [UInt64.toNat_or]; exact Nat.left_le_or
    have hi : ((0 : UInt64) - d).toNat ≤ (d ||| (0 - d)).toNat := by
      rw [UInt64.toNat_or]; exact Nat.right_le_or
    rw [UInt64.toNat_sub, UInt64.toNat_zero, Nat.add_zero, Nat.mod_eq_of_lt (by omega)] at hi
    have top : ((d ||| (0 - d)) >>> 63).toNat = 1 := by
      have := (d ||| (0 - d)).toNat_lt
      simp only [UInt64.toNat_shiftRight, Nat.shiftRight_eq_div_pow, UInt64.toNat_ofNat,
        Nat.reducePow, Nat.reduceMod]
      omega
    unfold eqBit
    rw [UInt8.toNat_sub, UInt64.toNat_toUInt8, top]
    rfl

private theorem select_exact (bit : UInt8) (x y : Scalar256) (h : bit.toNat ≤ 1) :
    select bit x y h = if bit.toNat = 1 then x else y := by
  have ext {a b : Scalar256} (same : a.bytes = b.bytes) : a = b := by
    cases a; cases b; exact mk.injEq .. |>.mpr same
  apply ext
  change ByteArray.mk (List.zipWith (ReduceByte.select bit) x.bytes.data.toList
    y.bytes.data.toList).toArray = _
  rw [Reduce256.select_list _ _ _ h (by simp [x.size, y.size])]
  split <;> simp

/-- Select x on equality, y otherwise. -/
def selectEq (i j : UInt64) (x y : Scalar256) : Scalar256 :=
  select (eqBit i j) x y (by rw [eqBit_eq]; split <;> decide)

theorem selectEq_eq (i j : UInt64) (x y : Scalar256) :
    selectEq i j x y = if i = j then x else y := by
  rw [selectEq, select_exact, eqBit_eq]
  split <;> simp

theorem selectEq_val (i j : UInt64) (x y : Scalar256) :
    (selectEq i j x y).val = if i = j then x.val else y.val := by
  rw [selectEq_eq]
  split <;> rfl

end SafeVote.Profile.Scalar256
