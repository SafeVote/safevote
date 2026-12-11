import SafeVote.Profile.ScalarAdd

/-! # Fixed-width scalar multiplication

Scan the multiplier from the most significant byte. Each byte contributes
eight rounds of doubling and adding a masked scalar. The proof relates the
result to multiplication modulo q, without a claim about execution time. -/

namespace SafeVote.Profile.Scalar256

private theorem low_bit (b : UInt8) : (b &&& 1).toNat ≤ 1 := by
  rw [UInt8.toNat_and, show (1 : UInt8).toNat = 1 from rfl, Nat.and_one_is_mod]
  omega

/-- Unwind the eight shifts from the most significant bit to the least. -/
private def rounds (x acc : Scalar256) (b : UInt8) : Nat → Scalar256
  | 0 => acc
  | n + 1 =>
    let prev := rounds x acc (b >>> 1) n
    add (add prev prev) (select (b &&& 1) x zero (low_bit b))

/-- Process all 32 bytes of the second scalar, including leading zeroes. -/
def mul (x y : Scalar256) : Scalar256 :=
  y.bytes.data.foldl (fun acc b => rounds x acc b 8) zero

private theorem selected_val (x : Scalar256) (b : UInt8) :
    (select (b &&& 1) x zero (low_bit b)).val = x.val * (b.toNat % 2) := by
  rw [select_val, UInt8.toNat_and, show (1 : UInt8).toNat = 1 from rfl, Nat.and_one_is_mod]
  rcases Nat.mod_two_eq_zero_or_one b.toNat with h | h <;> simp [h, zero_val]

private theorem half (b : UInt8) : (b >>> 1).toNat = b.toNat / 2 := by
  rw [UInt8.toNat_shiftRight, Nat.shiftRight_eq_div_pow]
  rfl

private theorem rounds_val (x acc : Scalar256) (pre : Nat)
    (ha : acc.val = x.val * pre % q) (b : UInt8) (n : Nat) (h : b.toNat < 2 ^ n) :
    (rounds x acc b n).val = x.val * (pre * 2 ^ n + b.toNat) % q := by
  induction n generalizing b with
  | zero =>
    rw [Nat.pow_zero] at h
    simp [rounds, show b.toNat = 0 by omega, ha]
  | succ n ih =>
    rw [Nat.pow_succ] at h
    have bound : (b >>> 1).toNat < 2 ^ n := by rw [half]; omega
    have decompose : pre * 2 ^ (n + 1) + b.toNat =
        (pre * 2 ^ n + (b >>> 1).toNat) + (pre * 2 ^ n + (b >>> 1).toNat) + b.toNat % 2 := by
      rw [Nat.pow_succ, ← Nat.mul_assoc, half]
      omega
    rw [rounds, add_val, add_val, ih _ bound, selected_val, ← Nat.add_mod,
      Nat.mod_add_mod, decompose]
    simp only [Nat.mul_add]

private theorem scan_val (x acc : Scalar256) (pre : Nat)
    (ha : acc.val = x.val * pre % q) (bs : List UInt8) :
    (bs.foldl (fun a b => rounds x a b 8) acc).val =
      x.val * bs.foldl (fun a b => a * 256 + b.toNat) pre % q := by
  induction bs generalizing acc pre with
  | nil => exact ha
  | cons b bs ih =>
    rw [List.foldl_cons, List.foldl_cons]
    exact ih _ _ (rounds_val x acc pre ha b 8 b.toNat_lt)

theorem mul_val (x y : Scalar256) : (mul x y).val = x.val * y.val % q := by
  rw [mul, ← Array.foldl_toList, show y.val = num y.bytes from rfl, num, ← Array.foldl_toList]
  exact scan_val x zero 0 (by simp [zero_val]) _

end SafeVote.Profile.Scalar256
