import SafeVote.Cbor.Theorems

/-! # Exact refusals for unsigned CBOR integers

The conditions below use the bytes of the big-endian argument and the size
of the encoder's canonical head. They do not assume that the decoder's
minimum-value table describes precisely the non-preferred encodings. -/

namespace SafeVote.Cbor

/-- Number of following bytes announced by an extended unsigned integer. -/
def UIntWidth (first k : Nat) : Prop :=
  (first = 24 ∧ k = 1) ∨ (first = 25 ∧ k = 2) ∨
  (first = 26 ∧ k = 4) ∨ (first = 27 ∧ k = 8)

private theorem uintWidth_iff {first : Nat} (lo : 24 ≤ first) (hi : first < 28) (k : Nat) :
    UIntWidth first k ↔ k = width first := by
  have cases : first = 24 ∨ first = 25 ∨ first = 26 ∨ first = 27 := by omega
  rcases cases with rfl | rfl | rfl | rfl <;> simp [UIntWidth, width]

private theorem shorter_iff {first : Nat} (lo : 24 ≤ first) (hi : first < 28) (n : Nat) :
    (head 0 n).size < 1 + width first ↔ n < least first := by
  rw [size_head]
  have cases : first = 24 ∨ first = 25 ∨ first = 26 ∨ first = 27 := by omega
  unfold tailOf infoOf
  repeat' split
  all_goals rcases cases with rfl | rfl | rfl | rfl
  all_goals simp only [size_digits, ByteArray.size_empty, width, least, Nat.reduceEqDiff, ↓reduceIte]
  all_goals omega

/-- Inside the input, a fixed-width big-endian field has exactly one value
    below the bound. In particular a missing byte cannot stand for zero. -/
private theorem digits_iff {bs : ByteArray} {k : Nat} (fits : 1 + k ≤ bs.size) (n : Nat) :
    (n < 256 ^ k ∧ bs.extract 1 (1 + k) = digits k n) ↔ n = number bs k 1 0 := by
  constructor
  · rintro ⟨bound, bytes⟩
    exact (number_digits k 1 n bound fits bytes).symm
  · rintro rfl
    have h := digits_number k 1 fits
    exact ⟨h.2, h.1.symm⟩

/-- For a whole unsigned item, classify *every* reported error and its
    priority. An empty input is included because `byte` is zero past EOF.
    Any suffix counts toward the size limit. Once the complete argument fits,
    a non-minimal head takes priority over trailing bytes. -/
theorem decode_uint_refusal_iff (limits : Limits) (bs : ByteArray) (code : String)
    (uint : (byte bs 0).toNat < 32) :
    (decode limits bs).mapError Refusal.code = .error code ↔
      let first := (byte bs 0).toNat
      if limits.size < bs.size then "encoding.size" = code
      else if bs.size = 0 then "encoding.truncated" = code
      else if first < 24 then 1 < bs.size ∧ "encoding.trailing" = code
      else if 28 ≤ first then
        (if first = 31 then "encoding.indefinite" else "encoding.reserved") = code
      else ∃ k, UIntWidth first k ∧
        if bs.size < 1 + k then "encoding.truncated" = code
        else ∃ n, (n < 256 ^ k ∧ bs.extract 1 (1 + k) = digits k n) ∧
          if (head 0 n).size < 1 + k then "encoding.not-shortest" = code
          else 1 + k < bs.size ∧ "encoding.trailing" = code := by
  simp only [decode]
  split
  · simp [Except.mapError, Refusal.code]
  · rename_i fit
    have enough : bs.size ≤ limits.size := by omega
    simp only [decodeFrom, Nat.zero_add, Nat.min_eq_left enough, ite_eq_right fit, item.eq_1,
      Nat.div_eq_of_lt uint, Nat.mod_eq_of_lt uint, Nat.le_zero, Nat.reduceEqDiff,
      or_self, ↓reduceIte]
    by_cases empty : bs.size = 0
    · simp [empty, Except.mapError, Refusal.code]
    simp only [ite_eq_right empty]
    by_cases small : (byte bs 0).toNat < 24
    · have h : ¬28 ≤ (byte bs 0).toNat := by omega
      simp only [ite_eq_right h, ite_eq_left small, argument]
      by_cases extra : 1 < bs.size <;> simp [extra, Except.mapError, Refusal.code]
    simp only [ite_eq_right small]
    by_cases high : 28 ≤ (byte bs 0).toNat
    · simp only [ite_eq_left high]
      by_cases last : (byte bs 0).toNat = 31 <;> simp [last, Except.mapError, Refusal.code]
    have lo := Nat.le_of_not_gt small
    have hi := Nat.lt_of_not_ge high
    simp only [ite_eq_right high, uintWidth_iff lo hi, exists_eq_left, argument, ite_eq_right small]
    by_cases cut : bs.size < 1 + width (byte bs 0).toNat
    · simp [cut, Except.mapError, Refusal.code]
    simp only [ite_eq_right cut, digits_iff (Nat.le_of_not_gt cut), exists_eq_left, shorter_iff lo hi]
    by_cases short : number bs (width (byte bs 0).toNat) 1 0 < least (byte bs 0).toNat
    · simp [short, Except.mapError, Refusal.code]
    by_cases extra : 1 + width (byte bs 0).toNat < bs.size <;>
      simp [short, extra, Except.mapError, Refusal.code]

end SafeVote.Cbor
