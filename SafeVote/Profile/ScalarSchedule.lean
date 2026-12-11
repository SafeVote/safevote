import SafeVote.Profile.ScalarMul

/-! # Bit order and intermediate residues of the private scalar multiplier

Expand the existing eight-round byte loop into a proof-only list fold.
The timing of compiled operations remains outside this proof. -/

namespace SafeVote.Profile.Scalar256
noncomputable section
namespace Schedule

abbrev Bit := { b : UInt8 // b.toNat ≤ 1 }

private theorem mask (b : UInt8) : (b &&& 1).toNat = b.toNat % 2 := by
  rw [UInt8.toNat_and, show (1 : UInt8).toNat = 1 from rfl, Nat.and_one_is_mod]

private def byte (b : UInt8) : Nat → List Bit
  | 0 => []
  | n + 1 => byte (b >>> 1) n ++ [⟨b &&& 1, by rw [mask]; omega⟩]

/-- Keep all eight bits of every byte, including leading zeroes. -/
def bits (y : Scalar256) : List Bit :=
  y.bytes.data.toList.flatMap fun b => byte b 8

/-- Each bit contributes one scalar mask and two modular additions. -/
def step (x acc : Scalar256) (bit : Bit) : Scalar256 :=
  add (add acc acc) (select bit.val x zero bit.property)

private theorem byte_length (b : UInt8) (n : Nat) : (byte b n).length = n := by
  induction n generalizing b <;> simp [byte, *]

theorem bits_length (y : Scalar256) : (bits y).length = 256 := by
  have count (bs : List UInt8) :
      (bs.flatMap fun b => byte b 8).length = bs.length * 8 := by
    induction bs with
    | nil => rfl
    | cons b bs ih =>
      rw [List.flatMap_cons, List.length_append, byte_length, ih, List.length_cons]
      omega
  rw [bits, count, Array.length_toList, ByteArray.size_data, y.size]

private def push (acc : Nat) (bit : Bit) := acc * 2 + bit.val.toNat

private theorem byte_value (b : UInt8) (n acc : Nat) (h : b.toNat < 2 ^ n) :
    (byte b n).foldl push acc = acc * 2 ^ n + b.toNat := by
  induction n generalizing b with
  | zero =>
    rw [Nat.pow_zero] at h
    simp [byte, show b.toNat = 0 by omega]
  | succ n ih =>
    have half : (b >>> 1).toNat = b.toNat / 2 := by
      rw [UInt8.toNat_shiftRight, Nat.shiftRight_eq_div_pow]
      rfl
    rw [Nat.pow_succ] at h
    rw [byte, List.foldl_append, List.foldl_cons, List.foldl_nil,
      ih _ (by rw [half]; omega), push, mask, half, Nat.pow_succ, ← Nat.mul_assoc]
    omega

private theorem bits_value (y : Scalar256) : (bits y).foldl push 0 = y.val := by
  have eight (acc : Nat) (b : UInt8) : (byte b 8).foldl push acc = acc * 256 + b.toNat :=
    byte_value b 8 acc b.toNat_lt
  rw [bits, List.foldl_flatMap, val, num, ← Array.foldl_toList]
  simp only [eight]

private theorem shift (bs : List Bit) (acc : Nat) :
    bs.foldl push acc = acc * 2 ^ bs.length + bs.foldl push 0 := by
  induction bs generalizing acc with
  | nil => simp
  | cons b bs ih =>
    rw [List.foldl_cons, List.foldl_cons, ih (push acc b), ih (push 0 b),
      List.length_cons, Nat.pow_succ, ← Nat.mul_assoc, push, push, Nat.add_mul]
    simp [Nat.mul_right_comm, Nat.add_assoc]

private theorem fits (bs : List Bit) : bs.foldl push 0 < 2 ^ bs.length := by
  induction bs with
  | nil => decide
  | cons b bs ih =>
    rw [List.foldl_cons, shift, push, Nat.zero_mul, Nat.zero_add, List.length_cons, Nat.pow_succ]
    have := b.property
    rcases Nat.eq_zero_or_pos b.val.toNat with h | h
    · rw [h, Nat.zero_mul]
      omega
    · rw [show b.val.toNat = 1 by omega, Nat.one_mul]
      omega

private theorem top_bits (y : Scalar256) (n : Nat) :
    ((bits y).take n).foldl push 0 = y.val / 2 ^ (256 - n) := by
  have join := congrArg (fun bs : List Bit => bs.foldl push 0) (List.take_append_drop n (bits y))
  rw [List.foldl_append, shift, bits_value] at join
  rw [← join, ← bits_length y, ← List.length_drop, Nat.add_comm, Nat.add_mul_div_right _ _
    (Nat.two_pow_pos _), Nat.div_eq_of_lt (fits _), Nat.zero_add]

private theorem step_val (x acc : Scalar256) (bit : Bit) :
    (step x acc bit).val = (acc.val * 2 + x.val * bit.val.toNat) % q := by
  rw [step, add_val, add_val, select_val, Nat.mod_add_mod, Nat.mul_two]
  have := bit.property
  rcases Nat.eq_zero_or_pos bit.val.toNat with h | h
  · simp [h, zero_val]
  · simp [show bit.val.toNat = 1 by omega]

private theorem fold_value (x acc : Scalar256) (pre : Nat)
    (ha : acc.val = x.val * pre % q) (bs : List Bit) :
    (bs.foldl (step x) acc).val = x.val * bs.foldl push pre % q := by
  induction bs generalizing pre acc with
  | nil => exact ha
  | cons b bs ih =>
    rw [List.foldl_cons, List.foldl_cons]
    apply ih
    rw [step_val, ha, push, Nat.mul_add, ← Nat.mul_assoc, Nat.mul_two, Nat.mul_two,
      ← Nat.mod_add_mod, ← Nat.add_mod, Nat.mod_add_mod]

end Schedule
open Schedule

/-- Expanding each byte is definitional. This uses the actual multiplier
    without appealing to its final modular multiplication theorem. -/
theorem mul_schedule (x y : Scalar256) :
    mul x y = (bits y).foldl (step x) zero ∧ (bits y).length = 256 := by
  refine ⟨?_, bits_length y⟩
  rw [mul, ← Array.foldl_toList, bits, List.foldl_flatMap]
  rfl

/-- After any prefix the accumulator holds the product of the multiplicand
    and the most significant bits already visited, modulo q. Continuing
    with the remaining bits gives the exact scalar returned by `mul`. -/
theorem mul_prefix (x y : Scalar256) (n : Nat) :
    let acc := ((bits y).take n).foldl (step x) zero
    acc.val = x.val * (y.val / 2 ^ (256 - n)) % q ∧
      ((bits y).drop n).foldl (step x) acc = mul x y := by
  dsimp only
  constructor
  · rw [fold_value x zero 0 (by simp [zero_val]), top_bits]
  · rw [← List.foldl_append, List.take_append_drop, (mul_schedule x y).1]

end
end SafeVote.Profile.Scalar256
