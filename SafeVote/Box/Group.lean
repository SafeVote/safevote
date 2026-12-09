import SafeVote.Box.Arithmetic
import SafeVote.Box.Framing
import SafeVote.Profile.Parameters

/-! # The fixed group, its arithmetic and its encoding

The soundness proofs need a small number of facts about `mul` and `power` and
about the fixed-width encoding `point`. This file collects them.

They rest on what `Profile/Parameters.lean` proves about the fixed parameters
`p`, `q` and `g`: `p` exceeds one and fits the 512 bytes of `point`, `q` is a
prime between `2 ^ 32` and `2 ^ 256`, and `g` is a residue other than one
whose `q`-th power is one. No assumption about the three numbers is left.
`p` is not proven prime and nothing here needs it. -/

namespace SafeVote.Box
open SafeVote.Profile

/-! ## Residues -/

theorem power_lt (a x : Nat) : power a x < p := by
  simp only [power, Nat.powMod_def]
  exact Nat.mod_lt _ p_pos

theorem mul_lt (a b : Nat) : mul a b < p := Nat.mod_lt _ p_pos

theorem power_zero (a : Nat) : power a 0 = 1 := by
  simp only [power, Nat.powMod_def, Nat.pow_zero, Nat.mod_eq_of_lt one_lt_p]

theorem power_one {a : Nat} (ha : a < p) : power a 1 = a := by
  simp only [power, Nat.powMod_def, Nat.pow_one, Nat.mod_eq_of_lt ha]

theorem one_power (x : Nat) : power 1 x = 1 := by
  simp only [power, Nat.powMod_def, Nat.one_pow, Nat.mod_eq_of_lt one_lt_p]

theorem mul_one {a : Nat} (ha : a < p) : mul a 1 = a := by
  simp only [mul, Nat.mul_one, Nat.mod_eq_of_lt ha]

theorem one_mul {a : Nat} (ha : a < p) : mul 1 a = a := by
  simp only [mul, Nat.one_mul, Nat.mod_eq_of_lt ha]

/-- Powers distribute over products. -/
theorem mul_power (a b x : Nat) : power (mul a b) x = mul (power a x) (power b x) := by
  simp only [mul, power, Nat.powMod_def]
  rw [← Nat.pow_mod, Nat.mul_pow, Nat.mul_mod]

theorem mul_mul_mul_comm (a b c d : Nat) :
    mul (mul a b) (mul c d) = mul (mul a c) (mul b d) := by
  simp only [mul, Nat.mod_mul_mod, Nat.mul_mod_mod]
  rw [Nat.mul_mul_mul_comm]

theorem power_succ (a x : Nat) : mul (power a x) a = power a (x + 1) := by
  simp only [mul, power, Nat.powMod_def, Nat.mod_mul_mod, Nat.pow_succ]

/-! ## Elements whose `q`-th power is one -/

theorem mul_order {a b : Nat} (ha : power a q = 1) (hb : power b q = 1) :
    power (mul a b) q = 1 := by
  rw [mul_power, ha, hb]
  exact mul_one one_lt_p

theorem power_order_closed {a : Nat} (ha : power a q = 1) (x : Nat) :
    power (power a x) q = 1 := by
  rw [power_power, Nat.mul_comm, ← power_power, ha, one_power]

/-- An element whose `q`-th power is one is not zero. -/
theorem pos_of_order {a : Nat} (ha : power a q = 1) : 0 < a := by
  apply Nat.pos_of_ne_zero
  intro h
  rw [h] at ha
  simp only [power, Nat.powMod_def, Nat.zero_pow q_pos, Nat.zero_mod] at ha
  cases ha

/-- Exponents that agree modulo `q` give the same power. -/
theorem power_congr {a : Nat} (ha : power a q = 1) {x y : Nat} (h : x % q = y % q) :
    power a x = power a y := by
  rw [power_order ha x, power_order ha y, h]

/-- An exponent that is one modulo `q` gives the element back. -/
theorem power_unit {a : Nat} (ha : power a q = 1) (hlt : a < p) {x : Nat} (h : x % q = 1) :
    power a x = a := by
  rw [power_order ha x, h, power_one hlt]

/-- An exponent that is zero modulo `q` gives one. -/
theorem power_null {a : Nat} (ha : power a q = 1) {x : Nat} (h : x % q = 0) : power a x = 1 := by
  rw [power_order ha x, h, power_zero]

/-- A factor whose `q`-th power is one can be cancelled. -/
theorem mul_left_cancel {a x y : Nat} (ha : power a q = 1) (hx : x < p) (hy : y < p)
    (h : mul a x = mul a y) : x = y := by
  have hinv : ∀ z, z < p → mul (power a (q - 1)) (mul a z) = z := by
    intro z hz
    rw [← mul_assoc, power_succ, Nat.sub_add_cancel q_pos, ha, one_mul hz]
  rw [← hinv x hx, ← hinv y hy, h]

/-- Exponents can be shifted away: `a ^ (x + n) = a ^ (x + m)` gives `a ^ n = a ^ m`. -/
theorem power_cancel {a : Nat} (ha : power a q = 1) {x n m : Nat}
    (h : power a (x + n) = power a (x + m)) : power a n = power a m := by
  rw [← power_add, ← power_add] at h
  exact mul_left_cancel (power_order_closed ha x) (power_lt _ _) (power_lt _ _) h

/-- For different numbers below `q`, the difference modulo `q` is not zero. -/
theorem difference_pos {c c' : Nat} (hc : c < q) (hc' : c' < q) (hne : c ≠ c') :
    0 < (c' + q - c) % q ∧ (c' + q - c) % q < q := by
  refine ⟨?_, Nat.mod_lt _ q_pos⟩
  rcases Nat.lt_or_gt_of_ne hne with h | h
  · rw [show c' + q - c = (c' - c) + q by omega, Nat.add_mod_right, Nat.mod_eq_of_lt (by omega)]
    omega
  · rw [Nat.mod_eq_of_lt (by omega)]
    omega

/-! ## The fixed-width encoding -/

theorem fixed_size (width n : Nat) : (fixed width n).size = width := by
  simp [fixed, ByteArray.size]

theorem point_size (n : Nat) : (point n).size = 512 := fixed_size 512 n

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

/-- `point` is injective on residues modulo `p`. The commitments of every proof
    are compared in this encoding. -/
theorem point_injective {x y : Nat} (hx : x < p) (hy : y < p) (h : point x = point y) :
    x = y :=
  fixed_injective (Nat.lt_trans hx p_fits) (Nat.lt_trans hy p_fits) h

/-- Two encoded pairs of residues agree only if the residues agree. -/
theorem point_pair_injective {a b a' b' : Nat} (ha : a < p) (hb : b < p) (ha' : a' < p)
    (hb' : b' < p) (h : point a ++ point b = point a' ++ point b') : a = a' ∧ b = b' := by
  obtain ⟨h1, h2⟩ := append_inj h (by rw [point_size, point_size])
  exact ⟨point_injective ha ha' h1, point_injective hb hb' h2⟩

end SafeVote.Box
