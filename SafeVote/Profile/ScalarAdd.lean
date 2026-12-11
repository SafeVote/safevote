import SafeVote.Profile.Scalar256

/-! # Addition of two canonical 256-bit scalars

The first pass returns the low 32 bytes and the carry. Adding 189 to
those bytes gives the candidate after subtracting q. At most one pass
can carry because the original sum is below 2q. Select that candidate
on either carry. Only the proofs decode the bytes as natural numbers. -/

namespace SafeVote.Profile.Scalar256
open Reduce256

/-- The two digits and the incoming carry sum to at most 511. -/
@[inline] private def addDigit (a b carry : UInt8) : UInt8 × UInt8 :=
  let sum := a.toUInt16 + b.toUInt16 + carry.toUInt16
  (sum.toUInt8, (sum >>> 8).toUInt8)

private theorem addDigit_eq (a b carry : UInt8) :
    (addDigit a b carry).1.toNat + 256 * (addDigit a b carry).2.toNat =
      a.toNat + b.toNat + carry.toNat := by
  simp only [addDigit, UInt16.toNat_toUInt8, UInt16.toNat_add, UInt8.toNat_toUInt16,
    UInt16.toNat_shiftRight, Nat.shiftRight_eq_div_pow, show (8 : UInt16).toNat = 8 from rfl,
    Nat.reduceMod, Nat.reducePow]
  have := UInt8.toNat_lt a
  have := UInt8.toNat_lt b
  have := UInt8.toNat_lt carry
  omega

private def addDigits : List UInt8 → List UInt8 → UInt8 × List UInt8
  | x :: xs, y :: ys =>
    let tail := addDigits xs ys
    let step := addDigit x y tail.1
    (step.2, step.1 :: tail.2)
  | _, _ => (0, [])

private theorem addDigits_length (xs ys : List UInt8) (len : xs.length = ys.length) :
    (addDigits xs ys).2.length = xs.length := by
  induction xs generalizing ys with
  | nil => cases ys <;> simp [addDigits]
  | cons x xs ih =>
    cases ys with
    | nil => simp at len
    | cons y ys => simp only [addDigits, List.length_cons, ih _ (Nat.succ.inj len)]

private theorem addDigits_value (xs ys : List UInt8) (len : xs.length = ys.length) :
    (addDigits xs ys).1.toNat * 256 ^ xs.length + value (addDigits xs ys).2 =
      value xs + value ys := by
  induction xs generalizing ys with
  | nil => cases ys <;> simp_all [addDigits, value]
  | cons x xs ih =>
    cases ys with
    | nil => simp at len
    | cons y ys =>
      have tail := Nat.succ.inj len
      specialize ih ys tail
      simp only [addDigits, value, List.length_cons, addDigits_length xs ys tail,
        ← tail, Nat.pow_succ']
      have step := congrArg (fun n : Nat => n * 256 ^ xs.length)
        (addDigit_eq x y (addDigits xs ys).1)
      simp only [Nat.add_mul, Nat.mul_assoc] at step
      rw [Nat.mul_left_comm _ 256]
      omega

private def addList (xs ys : List UInt8) : List UInt8 :=
  let low := addDigits xs ys
  let corrected := adjust low.2
  List.zipWith (ReduceByte.select (low.1 + corrected.1)) corrected.2 low.2

private theorem addList_value (xs ys : List UInt8) (hx : xs.length = 32) (hy : ys.length = 32)
    (xb : value xs < q) (yb : value ys < q) :
    value (addList xs ys) = (value xs + value ys) % q := by
  have same := hx.trans hy.symm
  have low := addDigits_value xs ys same
  have len := addDigits_length xs ys same
  have corrected := adjust_value (addDigits xs ys).2
  have small := value_lt (adjust (addDigits xs ys).2).2
  rw [q_value] at xb yb ⊢
  simp only [adjust_length, len, hx, Nat.reducePow] at low corrected small ⊢
  have carry : ((addDigits xs ys).1 + (adjust (addDigits xs ys).2).1).toNat =
      (addDigits xs ys).1.toNat + (adjust (addDigits xs ys).2).1.toNat := by
    rw [UInt8.toNat_add, Nat.mod_eq_of_lt (by omega)]
  unfold addList
  rw [select_list _ _ _ (by rw [carry]; omega) (adjust_length _), carry]
  split
  · rw [Nat.mod_eq_sub_mod (by omega), Nat.mod_eq_of_lt (by omega)]
    omega
  · rw [Nat.mod_eq_of_lt (by omega)]
    omega

private def addBytes (x y : Scalar256) : ByteArray :=
  ⟨(addList x.bytes.data.toList y.bytes.data.toList).toArray⟩

private theorem addBytes_val (x y : Scalar256) :
    num (addBytes x y) = (x.val + y.val) % q := by
  rw [num_value, addBytes, List.toList_toArray]
  unfold val
  rw [num_value, num_value]
  exact addList_value _ _ (by simpa using x.size) (by simpa using y.size)
    (by rw [← num_value]; exact x.lt) (by rw [← num_value]; exact y.lt)

/-- Add modulo q with two fixed-length carry passes and masked selection. -/
def add (x y : Scalar256) : Scalar256 :=
  ⟨addBytes x y, by
    have same : x.bytes.data.toList.length = y.bytes.data.toList.length := by
      simp [x.size, y.size]
    change (addList x.bytes.data.toList y.bytes.data.toList).toArray.size = 32
    simp [addList, adjust_length, addDigits_length _ _ same, x.size],
   by rw [addBytes_val]; exact Nat.mod_lt _ (by rw [q_value]; decide)⟩

theorem add_val (x y : Scalar256) : (add x y).val = (x.val + y.val) % q :=
  addBytes_val x y

end SafeVote.Profile.Scalar256
