import SafeVote.Sig.DerLength

/-! The executable DER signature reader accepts exactly the declared sequence of two minimal integers. -/

namespace SafeVote.Sig.Ecdsa.Der

private theorem tag_split (raw : Bytes) (tag : UInt8) (size : 1 ≤ raw.size)
    (head : raw[0]! = tag) : raw = ByteArray.empty.push tag ++ raw.extract 1 raw.size := by
  have first := ByteArray.extract_add_one (i := 0) (a := raw) size
  have h : raw[0] = tag := by simpa [getElem!_pos raw 0 (by omega : 0 < raw.size)] using head
  rw [h] at first
  calc
    raw = raw.extract 0 raw.size := ByteArray.extract_zero_size.symm
    _ = raw.extract 0 1 ++ raw.extract 1 raw.size :=
      ByteArray.extract_eq_extract_append_extract 1 (by decide) size
    _ = _ := by rw [first]; rfl

private theorem read_value {tag : UInt8} {raw contents tail : Bytes} :
    derValue tag raw = some (contents, tail) ↔
    1 ≤ raw.size ∧ raw[0]! = tag ∧ ∃ n rest,
      derLength (raw.extract 1 raw.size) = some (n, rest) ∧ n ≤ rest.size ∧
      rest.extract 0 n = contents ∧ rest.extract n rest.size = tail := by
  cases h : derLength (raw.extract 1 raw.size) with
  | none => simp [derValue, h, guard]
  | some pair =>
    obtain ⟨n, rest⟩ := pair
    by_cases size : 1 ≤ raw.size <;> by_cases head : raw[0]! = tag <;> by_cases fits : n ≤ rest.size <;>
      simp [derValue, guard, failure, size, head, h, fits, and_assoc] <;> grind


theorem value_iff {tag : UInt8} {raw contents tail : Bytes} :
    derValue tag raw = some (contents, tail) ↔ ∃ prefixBytes, Value tag contents prefixBytes ∧
      raw = prefixBytes ++ tail := by
  rw [read_value]
  constructor
  · rintro ⟨size, head, n, rest, read, fits, rfl, rfl⟩
    obtain ⟨hdr, length, eq⟩ := (length_iff (raw := _)).mp read
    have sized : (rest.extract 0 n).size = n := by simp [ByteArray.size_extract, Nat.min_eq_left fits]
    have canonical : Length (rest.extract 0 n).size hdr := by rw [sized]; exact length
    refine ⟨ByteArray.empty.push tag ++ hdr ++ rest.extract 0 n, ⟨hdr, canonical, rfl⟩, ?_⟩
    calc
      raw = ByteArray.empty.push tag ++ (hdr ++ rest) := (tag_split raw tag size head).trans (by rw [eq])
      _ = _ := by simp [ByteArray.append_assoc, Nat.max_eq_right fits]
  · rintro ⟨_, ⟨hdr, length, rfl⟩, rfl⟩
    let rest := contents ++ tail
    let payload := hdr ++ rest
    have sz : (ByteArray.empty.push tag).size = 1 := by simp
    have head : (ByteArray.empty.push tag ++ payload)[0]! = tag := by
      rw [getElem!_pos _ _ (by simp [ByteArray.size_append, sz]; omega)]
      exact (ByteArray.getElem_append_left (by rw [sz]; decide)).trans rfl
    simp only [ByteArray.append_assoc]
    refine ⟨by simp [ByteArray.size_append, sz], head, contents.size, rest, ?_, ?_, ?_, ?_⟩
    · apply (length_iff (raw := _)).mpr
      exact ⟨hdr, length, ByteArray.extract_append_eq_right sz.symm ByteArray.size_append⟩
    · simp [rest, ByteArray.size_append]
    · exact ByteArray.extract_append_eq_left rfl
    · exact ByteArray.extract_append_eq_right rfl ByteArray.size_append

private theorem read_integer {raw rest : Bytes} {n : Nat} :
    derNatural raw = some (n, rest) ↔
      ∃ contents, derValue 0x02 raw = some (contents, rest) ∧ Minimal contents ∧ toInt contents = n := by
  cases read : derValue 0x02 raw with
  | none => simp [derNatural, read]
  | some pair =>
    obtain ⟨b, tail⟩ := pair
    by_cases size : 1 ≤ b.size <;> by_cases sign : b[0]! < 128 <;>
      by_cases minimal : b.size = 1 ∨ b[0]! ≠ 0 ∨ (128 : UInt8) ≤ b[1]! <;>
      simp [derNatural, read, guard, failure, Minimal, size, sign, minimal] <;> grind

theorem integer_iff {raw tail : Bytes} {n : Nat} :
    derNatural raw = some (n, tail) ↔ ∃ part, Integer n part ∧ raw = part ++ tail := by
  rw [read_integer]
  constructor
  · rintro ⟨b, read, minimal, value⟩
    obtain ⟨part, valid, right⟩ := value_iff.mp read
    exact ⟨part, ⟨b, minimal, value, valid⟩, right⟩
  · rintro ⟨part, ⟨b, minimal, value, valid⟩, right⟩
    exact ⟨b, value_iff.mpr ⟨part, valid, right⟩, minimal, value⟩

private theorem read_signature {raw : Bytes} {r s : Nat} :
    decodeDer raw = some (r,s) ↔ ∃ contents afterR,
      derValue 0x30 raw = some (contents, ByteArray.empty) ∧
      derNatural contents = some (r, afterR) ∧ derNatural afterR = some (s, ByteArray.empty) := by
  cases seq : derValue 0x30 raw with
  | none => simp [decodeDer, seq]
  | some pair =>
    obtain ⟨contents, tail⟩ := pair
    by_cases empty : tail = ByteArray.empty
    · subst tail
      cases first : derNatural contents with
      | none => simp [decodeDer, seq, first, guard, ByteArray.isEmpty]
      | some pair =>
        obtain ⟨x, afterR⟩ := pair
        cases second : derNatural afterR with
        | none => simp [decodeDer, seq, first, second, guard, ByteArray.isEmpty]
        | some pair =>
          obtain ⟨y, afterS⟩ := pair
          by_cases done : afterS = ByteArray.empty <;>
            simp [decodeDer, seq, first, second, guard, failure, ByteArray.isEmpty,
              ByteArray.size_eq_zero_iff, done] <;> grind
    · simp [decodeDer, seq, guard, failure, ByteArray.isEmpty, ByteArray.size_eq_zero_iff, empty]

theorem decode_iff {raw : Bytes} {r s : Nat} : decodeDer raw = some (r, s) ↔ Signature r s raw := by
  rw [read_signature]
  constructor
  · rintro ⟨contents, afterR, seq, first, second⟩
    obtain ⟨seqBytes, sequence, source⟩ := value_iff.mp seq
    obtain ⟨a, ha, body⟩ := integer_iff.mp first
    obtain ⟨b, hb, endB⟩ := integer_iff.mp second
    simp only [ByteArray.append_empty] at endB source
    rw [body, endB, ← source] at sequence
    exact ⟨a, b, ha, hb, sequence⟩
  · rintro ⟨a, b, first, second, seq⟩
    refine ⟨a ++ b, b, value_iff.mpr ⟨raw, seq, by simp⟩,
      integer_iff.mpr ⟨a, first, rfl⟩, integer_iff.mpr ⟨b, second, by simp⟩⟩

end SafeVote.Sig.Ecdsa.Der
