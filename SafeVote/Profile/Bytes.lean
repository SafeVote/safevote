import SafeVote.Profile.Crypto

/-! # Byte strings with fixed-width fields

Every proof hashes a byte string made of fields. A field of fixed width can be
cut off again, from either end. This file proves that, and that the
fixed-width encoding `fixed` of a number that fits its width determines the
number. Nothing here is about a group. -/

namespace SafeVote.Profile

/-- Two concatenations that agree and are cut at the same place agree part by part. -/
theorem append_inj {a₁ a₂ b₁ b₂ : Bytes} (h : a₁ ++ b₁ = a₂ ++ b₂) (hsize : a₁.size = a₂.size) :
    a₁ = a₂ ∧ b₁ = b₂ := by
  have hdata : a₁.data.toList ++ b₁.data.toList = a₂.data.toList ++ b₂.data.toList := by
    rw [← Array.toList_append, ← Array.toList_append, ← ByteArray.data_append,
      ← ByteArray.data_append, h]
  have hlen : a₁.data.toList.length = a₂.data.toList.length := by
    rw [Array.length_toList, Array.length_toList, ByteArray.size_data, ByteArray.size_data, hsize]
  obtain ⟨ha, hb⟩ := List.append_inj hdata hlen
  exact ⟨ByteArray.ext (Array.toList_inj.mp ha), ByteArray.ext (Array.toList_inj.mp hb)⟩

/-- The same when the second parts have the same size. -/
theorem append_inj_right {a₁ a₂ b₁ b₂ : Bytes} (h : a₁ ++ b₁ = a₂ ++ b₂)
    (hsize : b₁.size = b₂.size) : a₁ = a₂ ∧ b₁ = b₂ := by
  have hs := congrArg ByteArray.size h
  simp only [ByteArray.size_append] at hs
  exact append_inj h (by omega)

theorem fixed_size (width n : Nat) : (fixed width n).size = width := by
  simp [fixed, ByteArray.size]

private theorem fixed_byte {width x y : Nat} (h : fixed width x = fixed width y) (k : Nat)
    (hk : k < width) : x >>> (8 * k) % 256 = y >>> (8 * k) % 256 := by
  have hdata := congrArg ByteArray.data h
  simp only [fixed] at hdata
  have hbyte := Array.map_inj_left.mp hdata (width - 1 - k) (Array.mem_range.mpr (by omega))
  rw [show width - 1 - (width - 1 - k) = k by omega] at hbyte
  have hnat := congrArg UInt8.toNat hbyte
  simpa only [Nat.toUInt8_eq, UInt8.toNat_ofNat', Nat.reducePow] using hnat

private theorem low_bytes {x y : Nat} : ∀ width : Nat,
    (∀ k, k < width → x >>> (8 * k) % 256 = y >>> (8 * k) % 256) →
      x % 256 ^ width = y % 256 ^ width
  | 0, _ => by simp only [Nat.pow_zero, Nat.mod_one]
  | width + 1, h => by
    have ih := low_bytes width (fun k hk => h k (Nat.lt_succ_of_lt hk))
    have hw := h width (Nat.lt_succ_self width)
    rw [Nat.shiftRight_eq_div_pow, Nat.shiftRight_eq_div_pow, Nat.pow_mul] at hw
    rw [Nat.pow_succ, Nat.mod_mul, Nat.mod_mul, ih]
    exact congrArg (fun t => y % 256 ^ width + 256 ^ width * t) hw

/-- Below `256 ^ width` the fixed-width encoding determines the number. -/
theorem fixed_injective {width x y : Nat} (hx : x < 256 ^ width) (hy : y < 256 ^ width)
    (h : fixed width x = fixed width y) : x = y := by
  have hlow := low_bytes width (fixed_byte h)
  rwa [Nat.mod_eq_of_lt hx, Nat.mod_eq_of_lt hy] at hlow

end SafeVote.Profile
