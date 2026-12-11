import SafeVote.Profile.Scalar256

/-! # Fixed-width scalar subtraction

The first pass borrows from a virtual high byte worth 2^256. A borrowed
result therefore exceeds the desired residue by 189. The second pass
always subtracts a full-width operand, with its low byte masked by the
borrow. The proof establishes the arithmetic result only. -/

namespace SafeVote.Profile.Scalar256
open Reduce256

/-- The signed difference lies in [-256, 255], so bit 15 records the borrow. -/
@[inline] private def digit (x y borrow : UInt8) : UInt8 × UInt8 :=
  let delta := x.toUInt16 - (y.toUInt16 + borrow.toUInt16)
  ((delta >>> 15).toUInt8, delta.toUInt8)

private theorem digit_eq (x y borrow : UInt8) (hb : borrow.toNat ≤ 1) :
    (digit x y borrow).1.toNat ≤ 1 ∧
    (digit x y borrow).2.toNat + y.toNat + borrow.toNat =
      x.toNat + 256 * (digit x y borrow).1.toNat := by
  simp only [digit, UInt16.toNat_toUInt8, UInt16.toNat_shiftRight, UInt16.toNat_sub,
    UInt16.toNat_add, UInt8.toNat_toUInt16, Nat.shiftRight_eq_div_pow,
    show (15 : UInt16).toNat = 15 from rfl, Nat.reduceMod, Nat.reducePow]
  have := x.toNat_lt
  have := y.toNat_lt
  omega

private def subtractDigits : List UInt8 → List UInt8 → UInt8 × List UInt8
  | x :: xs, y :: ys =>
    let tail := subtractDigits xs ys
    let step := digit x y tail.1
    (step.1, step.2 :: tail.2)
  | _, _ => (0, [])

private theorem subtractDigits_eq (xs ys : List UInt8) (len : xs.length = ys.length) :
    (subtractDigits xs ys).2.length = xs.length ∧
    (subtractDigits xs ys).1.toNat ≤ 1 ∧
    value (subtractDigits xs ys).2 + value ys =
      value xs + (subtractDigits xs ys).1.toNat * 256 ^ xs.length := by
  induction xs generalizing ys with
  | nil => cases ys <;> simp_all [subtractDigits, value]
  | cons x xs ih =>
    cases ys with
    | nil => simp at len
    | cons y ys =>
      have same := Nat.succ.inj len
      obtain ⟨size, bound, eq⟩ := ih ys same
      obtain ⟨bit, step⟩ := digit_eq x y _ bound
      refine ⟨congrArg Nat.succ size, bit, ?_⟩
      simp only [subtractDigits, value, size, ← same, List.length_cons, Nat.pow_succ']
      have scaled := congrArg (fun n : Nat => n * 256 ^ xs.length) step
      simp only [Nat.add_mul, Nat.mul_assoc] at scaled
      rw [Nat.mul_left_comm _ 256]
      omega

private def correction (borrow : UInt8) : List UInt8 :=
  List.replicate 31 0 ++ [ReduceByte.select borrow 189 0]

private theorem correction_value (borrow : UInt8) (h : borrow.toNat ≤ 1) :
    value (correction borrow) = 189 * borrow.toNat := by
  have pad (n : Nat) (v : UInt8) : value (List.replicate n 0 ++ [v]) = v.toNat := by
    induction n with
    | zero => simp [value]
    | succ n ih => rw [List.replicate_succ, List.cons_append, value, ih]; simp
  rw [correction, pad, ReduceByte.select_eq _ _ _ h]
  split <;> simp <;> omega

private def difference (xs ys : List UInt8) : List UInt8 :=
  let raw := subtractDigits xs ys
  (subtractDigits raw.2 (correction raw.1)).2

private theorem difference_eq (xs ys : List UInt8) (sx : xs.length = 32) (sy : ys.length = 32)
    (hx : value xs < q) (hy : value ys < q) :
    (difference xs ys).length = 32 ∧ value (difference xs ys) = (value xs + q - value ys) % q := by
  obtain ⟨size, bit, raw⟩ := subtractDigits_eq xs ys (sx.trans sy.symm)
  obtain ⟨len, _, final⟩ := subtractDigits_eq (subtractDigits xs ys).2
    (correction (subtractDigits xs ys).1) (by simp [size, sx, correction])
  rw [correction_value _ bit, size, sx] at final
  have out : (difference xs ys).length = 32 := len.trans (size.trans sx)
  refine ⟨out, ?_⟩
  have bound := value_lt (difference xs ys)
  rw [out] at bound
  have wrapped := value_lt (subtractDigits xs ys).2
  rw [size, sx] at wrapped
  rw [q_value] at hx hy ⊢
  unfold difference at bound ⊢
  simp only [sx, Nat.reducePow] at raw final bound wrapped hx hy ⊢
  by_cases h : value ys ≤ value xs
  · rw [Nat.mod_eq_sub_mod (by omega), Nat.mod_eq_of_lt (by omega)]
    omega
  · rw [Nat.mod_eq_of_lt (by omega)]
    omega

private def subBytes (x y : Scalar256) : ByteArray :=
  ⟨(difference x.bytes.data.toList y.bytes.data.toList).toArray⟩

private theorem subBytes_eq (x y : Scalar256) :
    (subBytes x y).size = 32 ∧ num (subBytes x y) = (x.val + q - y.val) % q := by
  have h := difference_eq x.bytes.data.toList y.bytes.data.toList
    (by simp [x.size]) (by simp [y.size])
    (by rw [← num_value]; exact x.lt) (by rw [← num_value]; exact y.lt)
  rw [num_value, val, val, num_value, num_value]
  exact ⟨by simpa [subBytes, ByteArray.size] using h.1, by simpa [subBytes] using h.2⟩

/-- The canonical residue of the difference, including when both inputs agree. -/
def sub (x y : Scalar256) : Scalar256 :=
  ⟨subBytes x y, (subBytes_eq x y).1, by
    rw [(subBytes_eq x y).2]
    exact Nat.mod_lt _ (by rw [q_value]; decide)⟩

theorem sub_val (x y : Scalar256) : (sub x y).val = (x.val + q - y.val) % q :=
  (subBytes_eq x y).2

end SafeVote.Profile.Scalar256
