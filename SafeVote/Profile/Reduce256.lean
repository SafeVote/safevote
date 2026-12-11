import SafeVote.Profile.Crypto
import SafeVote.Profile.ReduceByte

/-! # Reduction of a 32-byte digest modulo the profile subgroup order

Adding 189 overflows exactly when the digest is at least q. In that case the
low 32 bytes equal the digest minus q. The pass over the bytes and the mask
selection both have a fixed length. The proofs concern the result only. -/

namespace SafeVote.Profile.Reduce256

/-- The empty suffix supplies the initial addend to the least significant byte. -/
private def adjust : List UInt8 → UInt8 × List UInt8
  | [] => (189, [])
  | x :: xs =>
    let tail := adjust xs
    let step := ReduceByte.add x tail.1
    (step.2, step.1 :: tail.2)

private def transform (xs : List UInt8) : List UInt8 :=
  let result := adjust xs
  List.zipWith (ReduceByte.select result.1) result.2 xs

/-- Reduce a big-endian digest. Reject a wrong public input width with an empty result. -/
def reduce (b : ByteArray) : ByteArray :=
  if b.size = 32 then ⟨(transform b.data.toList).toArray⟩ else ByteArray.empty

theorem reduce_wrong_width (b : ByteArray) (h : b.size ≠ 32) : reduce b = ByteArray.empty := by
  rw [reduce, ite_eq_right h]

private theorem adjust_length (xs : List UInt8) : (adjust xs).2.length = xs.length := by
  induction xs <;> simp [adjust, *]

theorem reduce_size (b : ByteArray) (h : b.size = 32) : (reduce b).size = 32 := by
  rw [reduce, ite_eq_left h]
  change (transform b.data.toList).toArray.size = 32
  simp [transform, adjust_length, h]

private noncomputable def value : List UInt8 → Nat
  | [] => 0
  | x :: xs => x.toNat * 256 ^ xs.length + value xs

private theorem fold_value (xs : List UInt8) (n : Nat) :
    xs.foldl (fun a x => a * 256 + x.toNat) n = n * 256 ^ xs.length + value xs := by
  induction xs generalizing n with
  | nil => simp [value]
  | cons x xs ih =>
    rw [List.foldl_cons, ih, List.length_cons, value, Nat.pow_succ', Nat.add_mul,
      Nat.mul_assoc, Nat.add_assoc]

private theorem num_value (b : ByteArray) : num b = value b.data.toList := by
  rw [num, ← Array.foldl_toList, fold_value, Nat.zero_mul, Nat.zero_add]

private theorem value_lt (xs : List UInt8) : value xs < 256 ^ xs.length := by
  induction xs with
  | nil => decide
  | cons x xs ih =>
    rw [value, List.length_cons, Nat.pow_succ']
    have digit : x.toNat ≤ 255 := by have := x.toNat_lt; omega
    have := Nat.mul_le_mul_right (256 ^ xs.length) digit
    omega

private theorem adjust_value (xs : List UInt8) :
    (adjust xs).1.toNat * 256 ^ xs.length + value (adjust xs).2 = value xs + 189 := by
  induction xs with
  | nil => decide
  | cons x xs ih =>
    simp only [adjust, value, List.length_cons, adjust_length, Nat.pow_succ']
    have step := congrArg (fun n : Nat => n * 256 ^ xs.length)
      (ReduceByte.add_eq x (adjust xs).1).1
    simp only [Nat.add_mul, Nat.mul_assoc] at step
    rw [Nat.mul_left_comm _ 256]
    omega

private theorem select_list (xs ys : List UInt8) (carry : UInt8) (hc : carry.toNat ≤ 1)
    (len : xs.length = ys.length) :
    List.zipWith (ReduceByte.select carry) xs ys = if carry.toNat = 1 then xs else ys := by
  induction xs generalizing ys with
  | nil => cases ys <;> simp_all
  | cons x xs ih =>
    cases ys with
    | nil => simp at len
    | cons y ys =>
      rw [List.zipWith_cons_cons, ReduceByte.select_eq _ _ _ hc, ih _ (Nat.succ.inj len)]
      split <;> rfl

private theorem transform_value (xs : List UInt8) (len : xs.length = 32) :
    value (transform xs) = value xs % q := by
  have eq := adjust_value xs
  have bound := value_lt xs
  rw [q_value]
  simp only [len, Nat.reducePow] at eq bound ⊢
  have hc : (adjust xs).1.toNat ≤ 1 := by omega
  unfold transform
  rw [select_list _ _ _ hc (adjust_length xs)]
  split
  next h =>
    rw [h, Nat.one_mul] at eq
    rw [Nat.mod_eq_sub_mod (by omega), Nat.mod_eq_of_lt (by omega)]
    omega
  next h =>
    have zero : (adjust xs).1.toNat = 0 := by omega
    rw [zero, Nat.zero_mul] at eq
    have small := value_lt (adjust xs).2
    simp only [adjust_length, len, Nat.reducePow] at small
    exact (Nat.mod_eq_of_lt (by omega)).symm

theorem reduce_correct (b : ByteArray) (h : b.size = 32) :
    num (reduce b) = num b % q := by
  rw [num_value, num_value, reduce, ite_eq_left h]
  change value (transform b.data.toList).toArray.toList = _
  rw [List.toList_toArray, transform_value _ (by simpa using h)]

end SafeVote.Profile.Reduce256
