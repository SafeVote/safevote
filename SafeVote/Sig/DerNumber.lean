import SafeVote.Sig.DerGrammar
import SafeVote.Profile.FixedDecode
import SafeVote.Profile.Reduce256

/-! Uniqueness of the unsigned lengths and nonnegative INTEGER contents read by DER. -/

namespace SafeVote.Sig.Ecdsa.Der

open SafeVote.Profile (fixed num)
open SafeVote.Profile.Reduce256 (value value_lt)

theorem toInt_num (a : Bytes) : toInt a = num a := by
  simp only [toInt, num, Nat.mul_comm 256]

private theorem same_width {a b : Bytes} (width : a.size = b.size) (eq : toInt a = toInt b) :
    a = b := by
  simp only [toInt_num] at eq
  calc a = fixed a.size (num a) := (Profile.fixed_num a).symm
       _ = fixed b.size (num b) := by rw [width, eq]
       _ = b := Profile.fixed_num b

private theorem toInt_value (a : Bytes) : toInt a = value a.data.toList :=
  (toInt_num a).trans (Profile.Reduce256.num_value a)

private theorem list_byte (a : Bytes) (i : Nat) (h : i < a.size) :
    a.data.toList[i]! = a[i]! := by
  rw [getElem!_pos a.data.toList i (by simpa using h), getElem!_pos a i h]
  rfl

private theorem unsigned_lower {a : Bytes} (p : 0 < a.size) (hz : a[0]! ≠ 0) :
    256 ^ (a.size - 1) ≤ toInt a := by
  have len : a.data.toList.length = a.size := by simp
  have head := list_byte a 0 p
  rw [toInt_value]
  cases h : a.data.toList with
  | nil => simp [h] at len; omega
  | cons x xs =>
    simp [h] at head len
    have hn : 1 ≤ x.toNat := by
      have hx : x ≠ 0 := head ▸ hz
      have : x.toNat ≠ (0 : UInt8).toNat := fun h => hx (UInt8.toNat_inj.mp h)
      change x.toNat ≠ 0 at this
      omega
    rw [← len, Nat.add_sub_cancel, value]
    have := Nat.mul_le_mul_right (256 ^ xs.length) hn
    omega

/-- Omitting redundant leading zeroes makes an unsigned length unique across all widths. -/
theorem unsigned_unique {a b : Bytes} (pa : 0 < a.size) (pb : 0 < b.size)
    (ha : a[0]! ≠ 0) (hb : b[0]! ≠ 0) (eq : toInt a = toInt b) : a = b := by
  have distinguish {x y : Bytes} (width : x.size < y.size) (p : 0 < y.size) (z : y[0]! ≠ 0) :
      toInt x < toInt y := by
    have upper : toInt x < 256 ^ x.size := by simpa [toInt_value] using value_lt x.data.toList
    have power : 256 ^ x.size ≤ 256 ^ (y.size - 1) := Nat.pow_le_pow_right (by decide) (by omega)
    exact Nat.lt_of_lt_of_le upper (Nat.le_trans power (unsigned_lower p z))
  apply same_width _ eq
  have := fun (h : a.size < b.size) => distinguish h pb hb
  have := fun (h : b.size < a.size) => distinguish h pa ha
  omega

/-- A nonnegative INTEGER uses at most seven value bits in its first octet. -/
private theorem integer_upper {a : Bytes} (m : Minimal a) :
    toInt a < 128 * 256 ^ (a.size - 1) := by
  obtain ⟨pos, sign, _⟩ := m
  have len : a.data.toList.length = a.size := by simp
  have head := list_byte a 0 pos
  rw [toInt_value]
  cases h : a.data.toList with
  | nil => simp [h] at len; omega
  | cons x xs =>
    simp [h] at head len
    rw [← head] at sign
    have digit : x.toNat ≤ 127 := by
      change x.toNat < 128 at sign
      omega
    have := Nat.mul_le_mul_right (256 ^ xs.length) digit
    have := value_lt xs
    rw [← len, Nat.add_sub_cancel, value]
    omega

/-- Adding a second or later octet is required only after the shorter signed width fills. -/
private theorem integer_lower {a : Bytes} (m : Minimal a) (width : 2 ≤ a.size) :
    128 * 256 ^ (a.size - 2) ≤ toInt a := by
  obtain ⟨pos, _, required⟩ := m
  by_cases nz : a[0]! ≠ 0
  · have lower := unsigned_lower pos nz
    rw [show a.size - 1 = (a.size - 2) + 1 by omega, Nat.pow_succ'] at lower
    omega
  · have second : (128 : UInt8) ≤ a[1]! := required.resolve_left (by omega) |>.resolve_left nz
    have len : a.data.toList.length = a.size := by simp
    have next := list_byte a 1 (by omega)
    rw [toInt_value]
    cases h : a.data.toList with
    | nil => simp [h] at len; omega
    | cons x xs =>
      cases xs with
      | nil => simp [h] at len; omega
      | cons y ys =>
        simp [h] at next len
        rw [← next] at second
        change 128 ≤ y.toNat at second
        have := Nat.mul_le_mul_right (256 ^ ys.length) second
        rw [show a.size - 2 = ys.length by omega, value, value]
        omega

/-- An ECDSA component has only one minimally encoded nonnegative INTEGER contents string. -/
theorem integer_unique {a b : Bytes} (ha : Minimal a) (hb : Minimal b) (eq : toInt a = toInt b) :
    a = b := by
  have distinguish {x y : Bytes} (mx : Minimal x) (my : Minimal y) (lt : x.size < y.size) :
      toInt x < toInt y := by
    have pos := mx.1
    have power : 256 ^ (x.size - 1) ≤ 256 ^ (y.size - 2) := Nat.pow_le_pow_right (by decide) (by omega)
    exact Nat.lt_of_lt_of_le (integer_upper mx)
      (Nat.le_trans (Nat.mul_le_mul_left 128 power) (integer_lower my (by omega)))
  apply same_width _ eq
  have := distinguish ha hb
  have := distinguish hb ha
  omega

end SafeVote.Sig.Ecdsa.Der
