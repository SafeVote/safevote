import SafeVote.Profile.Reduce256
import SafeVote.Profile.FixedDecode

/-! # Private scalars for the integer suite

Store only the 32 big-endian bytes. The range and width proofs are erased.
Use `val` for specifications and explicit transitions to natural numbers. -/

namespace SafeVote.Profile

structure Scalar256 where
  bytes : ByteArray
  size : bytes.size = 32
  lt : num bytes < q

namespace Scalar256

def val (x : Scalar256) : Nat := num x.bytes

def fromDigest (b : ByteArray) (h : b.size = 32) : Scalar256 :=
  ⟨Reduce256.reduce b, Reduce256.reduce_size b h, by
    rw [Reduce256.reduce_correct b h]
    exact Nat.mod_lt _ (by rw [q_value]; decide)⟩

theorem fromDigest_val (b : ByteArray) (h : b.size = 32) :
    (fromDigest b h).val = num b % q := Reduce256.reduce_correct b h

private theorem fits (n : Nat) (h : n < q) : n < 256 ^ 32 := by
  rw [q_value] at h
  omega

def ofNat (n : Nat) (h : n < q) : Scalar256 :=
  ⟨fixed 32 n, fixed_size _ _, by rw [num_fixed (fits n h)]; exact h⟩

theorem ofNat_val (n : Nat) (h : n < q) : (ofNat n h).val = n :=
  num_fixed (fits n h)

def zero : Scalar256 := ofNat 0 (by rw [q_value]; decide)

theorem zero_val : zero.val = 0 := ofNat_val _ _

/-- Inspect every byte before deciding the exceptional zero policy. -/
def isZero (x : Scalar256) : Bool :=
  x.bytes.data.foldl (· ||| ·) (0 : UInt8) == 0

private theorem or_zero (xs : List UInt8) (a : UInt8) :
    xs.foldl (· ||| ·) a = 0 ↔ a = 0 ∧ Reduce256.value xs = 0 := by
  induction xs generalizing a with
  | nil => simp [Reduce256.value]
  | cons x xs ih =>
    simp [ih, UInt8.or_eq_zero_iff, Reduce256.value, Nat.mul_eq_zero, and_assoc]
    intros; rw [← UInt8.toNat_inj]; rfl

theorem isZero_iff (x : Scalar256) : x.isZero = true ↔ x.val = 0 := by
  rw [isZero, beq_iff_eq, ← Array.foldl_toList, or_zero, val, Reduce256.num_value]
  simp

private def selected (bit : UInt8) (x y : Scalar256) : ByteArray :=
  ⟨(List.zipWith (ReduceByte.select bit) x.bytes.data.toList y.bytes.data.toList).toArray⟩

private theorem selected_eq (bit : UInt8) (x y : Scalar256) (h : bit.toNat ≤ 1) :
    selected bit x y = if bit.toNat = 1 then x.bytes else y.bytes := by
  have len : x.bytes.data.toList.length = y.bytes.data.toList.length := by
    simp [x.size, y.size]
  rw [selected, Reduce256.select_list _ _ _ h len]
  split <;> simp

/-- The executable mask has a fixed public width. Only the proof compares the bit. -/
def select (bit : UInt8) (x y : Scalar256) (h : bit.toNat ≤ 1) : Scalar256 :=
  ⟨selected bit x y, by rw [selected_eq _ _ _ h]; split <;> simp [x.size, y.size],
    by rw [selected_eq _ _ _ h]; split <;> first | exact x.lt | exact y.lt⟩

theorem select_val (bit : UInt8) (x y : Scalar256) (h : bit.toNat ≤ 1) :
    (select bit x y h).val = if bit.toNat = 1 then x.val else y.val := by
  simp only [val, select, selected_eq _ _ _ h]
  split <;> rfl

end Scalar256
end SafeVote.Profile
