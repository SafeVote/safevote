import SafeVote.Sig.DerGrammar

/-! The executable definite-length reader consumes exactly the DER length
    header. Subsequent content is arbitrary and survives byte-for-byte. -/
namespace SafeVote.Sig.Ecdsa.Der

private abbrev octet (x : UInt8) := ByteArray.empty.push x

private theorem splitAt (raw : Bytes) (i : Nat) (h : i ≤ raw.size) :
    raw = raw.extract 0 i ++ raw.extract i raw.size := by
  simpa only [ByteArray.extract_zero_size] using
    (ByteArray.extract_eq_extract_append_extract (a := raw) (i := 0) i (Nat.zero_le i) h)

private theorem headRange (raw : Bytes) (h : 1 ≤ raw.size) :
    raw.extract 0 1 = octet raw[0]! := by
  rw [getElem!_pos raw 0 (by omega)]
  exact (ByteArray.extract_add_one (a := raw) (i := 0) h)

private theorem headAppend (x tail : Bytes) (h : 0 < x.size) : (x ++ tail)[0]! = x[0]! := by
  rw [getElem!_pos (x ++ tail) 0 (by rw [ByteArray.size_append]; omega),
    ByteArray.getElem_append_left h, getElem!_pos x 0 h]

private theorem consHead (b : UInt8) (tail : Bytes) : (octet b ++ tail)[0]! = b := by
  rw [headAppend _ _ (by simp [octet])]
  rfl

private theorem read_grammar {raw tail : Bytes} {n : Nat} (read : derLength raw = some (n,tail)) :
    ∃ header, Length n header ∧ raw = header ++ tail := by
  by_cases present : 1 ≤ raw.size
  · by_cases short : raw[0]!.toNat < 128
    · simp [derLength,guard,present,short] at read
      obtain ⟨rfl,rfl⟩ := read
      refine ⟨_,.short _ short,?_⟩
      simpa [headRange _ present] using splitAt raw 1 present
    · let k := raw[0]!.toNat - 128
      let digits := raw.extract 1 (1 + k)
      by_cases counts : (decide (1 ≤ k) && decide (k < 127) && decide (1+k ≤ raw.size)) = true
      · by_cases valid : (raw[1]! != 0 && decide (128 ≤ toInt digits)) = true
        · have eq := read
          simp only [derLength,guard,present,short] at eq
          simp only [k] at counts
          simp only [digits,k] at valid
          simp [counts,valid] at eq
          obtain ⟨rfl,rfl⟩ := eq
          change (decide (1 ≤ k) && decide (k < 127) && decide (1+k ≤ raw.size)) = true at counts
          change (raw[1]! != 0 && decide (128 ≤ toInt digits)) = true at valid
          simp only [Bool.and_eq_true, decide_eq_true_eq] at counts valid
          obtain ⟨⟨pos,small⟩,fits⟩ := counts
          have width : digits.size = k := by simp [digits,ByteArray.size_extract,Nat.min_eq_left fits]
          have first : digits[0]! = raw[1]! := by
            rw [getElem!_pos digits 0 (by omega), getElem!_pos raw 1 (by omega)]
            exact ByteArray.getElem_extract _
          have lead : (128 + digits.size).toUInt8 = raw[0]! := by
            rw [width,show 128+k = raw[0]!.toNat by dsimp [k]; omega]
            simp
          refine ⟨_,.long digits (by omega) (by omega) (by simpa [first] using valid.1) valid.2,?_⟩
          have span := ByteArray.extract_eq_extract_append_extract (a := raw) (i := 0)
            (k := 1+k) 1 (by omega) (by omega)
          rw [lead]
          change raw = octet raw[0]! ++ raw.extract 1 (1+k) ++ raw.extract (1+k) raw.size
          rw [← headRange raw present, ← span]
          exact splitAt raw (1+k) fits
        · dsimp [digits,k] at valid
          dsimp [k] at counts
          simp only [derLength,guard,present,short,counts,valid, ↓reduceIte] at read
          cases read
      · dsimp [k] at counts
        simp only [derLength,guard,present,short,counts, ↓reduceIte] at read
        cases read
  · simp [derLength,guard,present] at read
    cases read

private theorem grammar_read {header : Bytes} {n : Nat} (length : Length n header) (tail : Bytes) :
    derLength (header ++ tail) = some (n,tail) := by
  cases length with
  | short n lt =>
    have byte : n.toUInt8.toNat = n := by simp [Nat.mod_eq_of_lt (by omega : n < 256)]
    have pos : 1 ≤ (octet n.toUInt8 ++ tail).size := by simp [octet]
    have rest : (octet n.toUInt8 ++ tail).extract 1 (octet n.toUInt8 ++ tail).size = tail :=
      ByteArray.extract_append_eq_right (by simp [octet]) ByteArray.size_append
    change derLength (octet n.toUInt8 ++ tail) = _
    simp only [derLength,guard,pos,consHead,byte,lt,rest,↓reduceIte]
    rfl
  | long digits pos lt first large =>
    let tag := octet (128+digits.size).toUInt8
    let raw := tag ++ digits ++ tail
    have tagSize : tag.size = 1 := by simp [tag,octet]
    have rawSize : raw.size = 1+digits.size+tail.size := by simp [raw,tagSize]
    have byte : raw[0]!.toNat = 128+digits.size := by
      simp only [raw, ByteArray.append_assoc, tag, consHead]
      simp [Nat.mod_eq_of_lt (by omega : 128+digits.size < 256)]
    have lead : raw[1]! = digits[0]! := by
      have h : 1 < raw.size := by omega
      rw [getElem!_pos raw 1 h, getElem!_pos digits 0 pos]
      change (tag ++ digits ++ tail)[1] = _
      rw [ByteArray.getElem_append_left (by simp [tagSize]; omega)]
      rw [ByteArray.getElem_append_right (by omega)]
      simp only [tagSize, Nat.sub_self]
    have field : raw.extract 1 (1+digits.size) = digits := by
      change (tag ++ digits ++ tail).extract 1 (1+digits.size) = _
      rw [ByteArray.append_assoc]
      simpa only [tagSize, Nat.add_zero] using
        (ByteArray.extract_append_size_add (a := tag) (b := digits ++ tail) (i := 0) (j := digits.size)).trans
          (ByteArray.extract_append_eq_left rfl)
    have suffixEq : raw.extract (1+digits.size) raw.size = tail :=
      ByteArray.extract_append_eq_right (by simp [tagSize]) ByteArray.size_append
    change derLength raw = _
    have present : 1 ≤ raw.size := by omega
    have long : ¬ 128+digits.size < 128 := by omega
    have fit : 1+digits.size ≤ raw.size := by omega
    have count : 1 ≤ digits.size := by omega
    simp [derLength,guard,present,byte,long,field,lead,suffixEq,count,lt,fit,first,large]

theorem length_iff {raw tail : Bytes} {n : Nat} :
    derLength raw = some (n,tail) ↔ ∃ header, Length n header ∧ raw = header ++ tail :=
  ⟨read_grammar, fun ⟨_,length,rawEq⟩ => rawEq ▸ grammar_read length _⟩

end SafeVote.Sig.Ecdsa.Der
