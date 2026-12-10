import SafeVote.Profile.Bytes

namespace SafeVote.Profile

private theorem fixed_succ_data (width n : Nat) :
    (fixed (width + 1) n).data = (fixed width (n / 256)).data.push n.toUInt8 := by
  simp only [fixed, Array.range_succ, ← Array.push_eq_append, Array.map_push,
    Nat.add_sub_cancel, Nat.sub_self, Nat.mul_zero, Nat.shiftRight_zero]
  congr 1
  apply Array.map_congr_left
  intro i hi
  have lt := Array.mem_range.mp hi
  rw [show width - i = 1 + (width - 1 - i) by omega, Nat.mul_add, Nat.mul_one,
    Nat.shiftRight_eq_div_pow, Nat.shiftRight_eq_div_pow, Nat.pow_add, Nat.div_div_eq_div_mul]

/-- Decoding a big-endian field recovers every integer that fits its width. -/
theorem num_fixed {n width : Nat} (h : n < 256 ^ width) : num (fixed width n) = n := by
  induction width generalizing n with
  | zero =>
    rw [Nat.pow_zero] at h
    obtain rfl : n = 0 := by omega
    rw [num, ← Array.foldl_toList]
    simp [fixed]
  | succ width ih =>
    rw [Nat.pow_succ] at h
    have hi := ih ((Nat.div_lt_iff_lt_mul (by decide : 0 < 256)).mpr h)
    unfold num at hi ⊢
    rw [fixed_succ_data, Array.foldl_push, hi, Nat.toUInt8_eq, UInt8.toNat_ofNat',
      Nat.mul_comm]
    exact Nat.div_add_mod n 256

end SafeVote.Profile
