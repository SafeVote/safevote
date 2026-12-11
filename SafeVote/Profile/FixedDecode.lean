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

/-- Keeping the original width also recovers all the leading zero bytes. -/
theorem fixed_num (b : Bytes) : fixed b.size (num b) = b := by
  have h := Array.foldl_induction (as := b.data) (init := 0)
    (f := fun (n : Nat) (x : UInt8) => n * 256 + x.toNat)
    (fun i n => (fixed i n).data = b.data.extract 0 i)
    (by simp [fixed]) (by
      intro i n ih
      have digit : (n * 256 + b.data[i].toNat).toUInt8 = b.data[i] := by
        apply UInt8.toNat_inj.mp
        rw [Nat.toUInt8_eq, UInt8.toNat_ofNat']
        have := b.data[i].toNat_lt
        omega
      rw [fixed_succ_data, Array.extract_succ_right (by omega) i.isLt,
        show (n * 256 + b.data[i].toNat) / 256 = n by have := b.data[i].toNat_lt; omega,
        digit, ih]
      rfl)
  rw [Array.extract_eq_self_of_le (Nat.le_refl _)] at h
  exact ByteArray.ext h

end SafeVote.Profile
