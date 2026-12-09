import SafeVote.Cbor.Sound
import SafeVote.Cbor.Complete

/-! # The encoding theorems

Statements about `encode`, `decode`, `decodeFrom` and `decodePrefix` as defined
in `SafeVote/Cbor.lean` and run by the executable.

* `decode_iff`: `decode` accepts exactly the encodings of values within the limits.
* `decode_encode`: decoding the encoding of a value returns the value.
* `encode_of_decode`: bytes that decode to a value are the encoding of that value.
* `encode_injective`, `decode_agree`: so different values have different
  encodings, and a digest of accepted bytes commits to one value.
* `decodeFrom_iff`, `decodePrefix_iff`: the prefix decoder consumes exactly the
  encoding of what it returns and leaves the rest.
* `encode_append_inj`, `encodeAll_injective`: a row cannot be cut in two ways,
  so a sequence of rows has one reading.

The round-trip statements need the size limit to be below 2^64. A head cannot
carry a longer length, so no longer string has an encoding. -/

namespace SafeVote.Cbor

/-- The sixteen refusals have sixteen different names. -/
theorem Refusal.code_injective {a b : Refusal} (h : a.code = b.code) : a = b := by
  cases a <;> cases b <;> first | rfl | exact absurd h (by decide)

/-! ## One item at a position -/

/-- What `decodeFrom` accepted. It read the bytes from `pos` up to `next`, they
    are the encoding of the value, and the value is within the limits. -/
theorem decodeFrom_ok {limits : Limits} {bs : ByteArray} {pos next : Nat} {v : Value}
    (h : decodeFrom limits bs pos = .ok (v, next)) :
    next = pos + (encode v).size ∧ next ≤ bs.size ∧ bs.extract pos next = encode v ∧
      v.depth ≤ limits.depth ∧ (encode v).size ≤ limits.size := by
  obtain ⟨hlt, hle, hbytes, hdepth⟩ :=
    item_sound (Nat.min_le_left _ _) limits.depth pos v next h
  have hnext : next ≤ bs.size := Nat.le_trans hle (Nat.min_le_left _ _)
  have hlimit : next ≤ pos + limits.size := Nat.le_trans hle (Nat.min_le_right _ _)
  have hsize : (encode v).size = next - pos := by rw [← hbytes, size_extract_of_le hnext]
  exact ⟨by omega, hnext, hbytes, hdepth, by omega⟩

/-- `decodeFrom` accepts exactly the encodings of values within the limits,
    wherever they stand in the input. -/
theorem decodeFrom_iff {limits : Limits} (hlimit : limits.size < 2 ^ 64) {bs : ByteArray}
    {pos next : Nat} {v : Value} :
    decodeFrom limits bs pos = .ok (v, next) ↔
      next = pos + (encode v).size ∧ next ≤ bs.size ∧ bs.extract pos next = encode v ∧
        v.depth ≤ limits.depth ∧ (encode v).size ≤ limits.size := by
  refine ⟨decodeFrom_ok, ?_⟩
  rintro ⟨rfl, hnext, hbytes, hdepth, hsize⟩
  exact item_complete (Nat.min_le_left _ _) limits.depth v pos hdepth (by omega)
    (Nat.le_min.mpr ⟨hnext, by omega⟩) hbytes

/-! ## The whole input -/

/-- What `decode` accepted is the encoding of the value it returned, and the
    value is within the limits. This direction needs nothing about the limits. -/
theorem decode_ok {limits : Limits} {bs : ByteArray} {v : Value} (h : decode limits bs = .ok v) :
    bs = encode v ∧ v.depth ≤ limits.depth ∧ bs.size ≤ limits.size := by
  unfold decode at h
  split at h
  · cases h
  · rename_i hfits
    split at h
    · cases h
    · rename_i w next hfrom
      obtain ⟨hnext, hle, hbytes, hdepth, -⟩ := decodeFrom_ok hfrom
      split at h
      · cases h
      · rename_i hend
        cases h
        have hall : next = bs.size := by omega
        rw [hall, ByteArray.extract_zero_size] at hbytes
        exact ⟨hbytes, hdepth, by omega⟩

/-- `decode` accepts exactly the encodings of values within the limits. -/
theorem decode_iff {limits : Limits} (hlimit : limits.size < 2 ^ 64) {bs : ByteArray} {v : Value} :
    decode limits bs = .ok v ↔
      bs = encode v ∧ v.depth ≤ limits.depth ∧ bs.size ≤ limits.size := by
  refine ⟨decode_ok, ?_⟩
  rintro ⟨rfl, hdepth, hsize⟩
  have hfrom : decodeFrom limits (encode v) 0 = .ok (v, 0 + (encode v).size) :=
    (decodeFrom_iff hlimit).mpr
      ⟨rfl, by omega, by rw [Nat.zero_add, ByteArray.extract_zero_size], hdepth, hsize⟩
  have hfits : ¬limits.size < (encode v).size := by omega
  unfold decode
  simp only [hfits, ↓reduceIte, hfrom, Nat.zero_add, Nat.lt_irrefl]

/-- Round trip. Decoding the encoding of a value within the limits returns the value. -/
theorem decode_encode {limits : Limits} (hlimit : limits.size < 2 ^ 64) {v : Value}
    (hdepth : v.depth ≤ limits.depth) (hsize : (encode v).size ≤ limits.size) :
    decode limits (encode v) = .ok v :=
  (decode_iff hlimit).mpr ⟨rfl, hdepth, hsize⟩

/-- Uniqueness. Bytes that decode to a value are the encoding of that value. -/
theorem encode_of_decode {limits : Limits} {bs : ByteArray} {v : Value}
    (h : decode limits bs = .ok v) : bs = encode v :=
  (decode_ok h).1

/-- Different values have different encodings. -/
theorem encode_injective {v w : Value} (hsize : (encode v).size < 2 ^ 64)
    (h : encode v = encode w) : v = w := by
  generalize hn : (encode v).size = n at hsize
  have hv := decode_encode (limits := ⟨max v.depth w.depth, n⟩) hsize
    (Nat.le_max_left _ _) (Nat.le_of_eq hn)
  have hw := decode_encode (limits := ⟨max v.depth w.depth, n⟩) hsize
    (Nat.le_max_right _ _) (by rw [← h]; exact Nat.le_of_eq hn)
  rw [h, hw] at hv
  cases hv
  rfl

/-- One input, one value. Two decoders that accept the same bytes, each under
    limits of its own, read the same value. A digest of accepted bytes therefore
    commits to exactly one value. -/
theorem decode_agree {first second : Limits} (hlimit : first.size < 2 ^ 64) {bs : ByteArray}
    {v w : Value} (hv : decode first bs = .ok v) (hw : decode second bs = .ok w) : v = w := by
  obtain ⟨hbytes, -, hsize⟩ := decode_ok hv
  have hother := encode_of_decode hw
  rw [hbytes] at hsize hother
  exact encode_injective (by omega) hother

/-! ## One item from the front -/

/-- What `decodePrefix` accepted. The input is the encoding of the value it
    returned followed by the rest it returned. -/
theorem decodePrefix_ok {limits : Limits} {bs rest : ByteArray} {v : Value}
    (h : decodePrefix limits bs = .ok (v, rest)) :
    bs = encode v ++ rest ∧ v.depth ≤ limits.depth ∧ (encode v).size ≤ limits.size := by
  unfold decodePrefix at h
  split at h
  · cases h
  · rename_i w next hfrom
    cases h
    obtain ⟨hnext, hle, hbytes, hdepth, hsize⟩ := decodeFrom_ok hfrom
    refine ⟨?_, hdepth, hsize⟩
    rw [← hbytes, ← extract_split (Nat.zero_le _) hle, ByteArray.extract_zero_size]

/-- `decodePrefix` accepts exactly an encoding within the limits followed by
    anything, consumes the encoding and returns what follows it. -/
theorem decodePrefix_iff {limits : Limits} (hlimit : limits.size < 2 ^ 64) {bs rest : ByteArray}
    {v : Value} :
    decodePrefix limits bs = .ok (v, rest) ↔
      bs = encode v ++ rest ∧ v.depth ≤ limits.depth ∧ (encode v).size ≤ limits.size := by
  refine ⟨decodePrefix_ok, ?_⟩
  rintro ⟨rfl, hdepth, hsize⟩
  obtain ⟨hfront, hback⟩ := extract_eq_append (bs := encode v ++ rest) (i := 0)
    (Nat.zero_le _) (Nat.le_refl _) ByteArray.extract_zero_size
  have hfrom : decodeFrom limits (encode v ++ rest) 0 = .ok (v, 0 + (encode v).size) :=
    (decodeFrom_iff hlimit).mpr
      ⟨rfl, by rw [ByteArray.size_append]; omega, hfront, hdepth, hsize⟩
  unfold decodePrefix
  rw [hfrom]
  dsimp only
  rw [hback]

/-- An encoding followed by anything is cut in one place only: no encoding is
    the start of another. -/
theorem encode_append_inj {v w : Value} {r s : ByteArray} (hv : (encode v).size < 2 ^ 64)
    (hw : (encode w).size < 2 ^ 64) (h : encode v ++ r = encode w ++ s) : v = w ∧ r = s := by
  have hlimit : max (encode v).size (encode w).size < 2 ^ 64 := Nat.max_lt.mpr ⟨hv, hw⟩
  have hleft := Nat.le_max_left (encode v).size (encode w).size
  have hright := Nat.le_max_right (encode v).size (encode w).size
  generalize max (encode v).size (encode w).size = size at hlimit hleft hright
  have hfirst : decodePrefix ⟨max v.depth w.depth, size⟩ (encode v ++ r) = .ok (v, r) :=
    (decodePrefix_iff hlimit).mpr ⟨rfl, Nat.le_max_left _ _, hleft⟩
  have hsecond : decodePrefix ⟨max v.depth w.depth, size⟩ (encode v ++ r) = .ok (w, s) :=
    (decodePrefix_iff hlimit).mpr ⟨h, Nat.le_max_right _ _, hright⟩
  rw [hfirst] at hsecond
  cases hsecond
  exact ⟨rfl, rfl⟩

/-- A sequence of rows has one reading: equal concatenations have equal rows. -/
theorem encodeAll_injective {xs ys : List Value} (hsize : (encodeAll xs).size < 2 ^ 64)
    (h : encodeAll xs = encodeAll ys) : xs = ys := by
  induction xs generalizing ys with
  | nil =>
    cases ys with
    | nil => rfl
    | cons y ys =>
      have hpos := size_encode_pos y
      rw [encodeAll_nil, encodeAll_cons] at h
      have := congrArg ByteArray.size h
      rw [ByteArray.size_append, ByteArray.size_empty] at this
      omega
  | cons x xs ih =>
    cases ys with
    | nil =>
      have hpos := size_encode_pos x
      rw [encodeAll_nil, encodeAll_cons] at h
      have := congrArg ByteArray.size h
      rw [ByteArray.size_append, ByteArray.size_empty] at this
      omega
    | cons y ys =>
      have hlen := congrArg ByteArray.size h
      rw [encodeAll_cons, ByteArray.size_append] at hsize
      rw [encodeAll_cons, encodeAll_cons] at h
      rw [encodeAll_cons, encodeAll_cons, ByteArray.size_append, ByteArray.size_append] at hlen
      obtain ⟨rfl, hrest⟩ := encode_append_inj (by omega) (by omega) h
      rw [ih (by omega) hrest]

end SafeVote.Cbor
