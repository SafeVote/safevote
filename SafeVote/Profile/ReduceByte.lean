/-! # Byte operations for reduction modulo the 256-bit subgroup order

Only the specifications convert to natural numbers or branch on the carry.
The equations describe results, without making a timing claim. -/

namespace SafeVote.Profile.ReduceByte

/-- Return the low byte and the carry. The widened sum is at most 510. -/
@[inline] def add (a b : UInt8) : UInt8 × UInt8 :=
  let sum := a.toUInt16 + b.toUInt16
  (sum.toUInt8, (sum >>> 8).toUInt8)

theorem add_eq (a b : UInt8) :
    (add a b).1.toNat + 256 * (add a b).2.toNat = a.toNat + b.toNat ∧
    (add a b).2.toNat ≤ 1 := by
  simp only [add, UInt16.toNat_toUInt8, UInt16.toNat_add, UInt8.toNat_toUInt16,
    UInt16.toNat_shiftRight, Nat.shiftRight_eq_div_pow, show (8 : UInt16).toNat = 8 from rfl,
    Nat.reduceMod, Nat.reducePow]
  have := UInt8.toNat_lt a
  have := UInt8.toNat_lt b
  omega

/-- A carry of one expands to an all-ones mask by unsigned subtraction. -/
@[inline] def select (carry x y : UInt8) : UInt8 :=
  let mask := 0 - carry
  (x &&& mask) ||| (y &&& ~~~mask)

theorem select_eq (carry x y : UInt8) (h : carry.toNat ≤ 1) :
    select carry x y = if carry.toNat = 1 then x else y := by
  have hc : carry = 0 ∨ carry = 1 := by
    rw [← UInt8.toNat_inj, ← UInt8.toNat_inj]
    simp
    omega
  rcases hc with rfl | rfl <;> simp [select]

end SafeVote.Profile.ReduceByte
