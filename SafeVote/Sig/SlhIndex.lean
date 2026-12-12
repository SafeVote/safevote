import SafeVote.Sig.SlhDsa

namespace SafeVote.Sig.SlhDsa

/-- Read a big-endian word by its byte positions in the enclosing digest. -/
def indexWord (x : Bytes) (start width : Nat) : Nat :=
  (List.range width).foldl (fun acc i => 256 * acc + x[start + i]!.toNat) 0

private theorem toInt_fold (x : Bytes) (n : Nat) : toInt x n = indexWord x 0 n := by
  simp [toInt, indexWord, List.range_eq_range']

private theorem indexWord_succ (x : Bytes) (start n : Nat) :
    indexWord x start (n + 1) = 256 * indexWord x start n + x[start + n]!.toNat := by
  simp [indexWord, List.range_succ, List.foldl_append]

/-- Algorithm 2 on a complete byte sequence is the base-256 Horner fold. -/
theorem toInt_eq_bigEndian (x : Bytes) :
    toInt x x.size = x.data.toList.foldl (fun acc b => 256 * acc + b.toNat) 0 := by
  have order : (List.range x.size).map (fun i => x[i]!) = x.data.toList := by
    apply List.ext_getElem (by
      simp only [List.length_map, List.length_range, Array.length_toList]
      rfl)
    intro i hi _
    have bound : i < x.size := by simpa using hi
    simp only [List.getElem_map, List.getElem_range, Array.getElem_toList]
    rw [getElem!_pos x i bound]
    rfl
  rw [← order, List.foldl_map, toInt_fold]
  simp [indexWord]

/-- A complete width-byte word uses at most 8 * width bits. -/
theorem toInt_lt_pow (x : Bytes) (n : Nat) (within : n ≤ x.size) :
    toInt x n < 256 ^ n := by
  rw [toInt_fold]
  induction n with
  | zero => simp [indexWord]
  | succ n ih =>
    have prior := ih (by omega)
    have last := UInt8.toNat_lt (x[0 + n]!)
    rw [indexWord_succ, Nat.pow_succ]
    omega

/-- Interpret a digest segment in place. The bound prevents extract from
    shortening it and ensures every contributing byte belongs to the digest. -/
theorem toInt_extract_eq_indexWord (x : Bytes) (start width : Nat)
    (within : start + width ≤ x.size) :
    toInt (x.extract start (start + width)) width = indexWord x start width := by
  rw [toInt_fold]
  generalize he : x.extract start (start + width) = segment
  have size : segment.size = width := by
    simp [← he, ByteArray.size_extract, Nat.min_eq_left within]
  have same (i : Nat) (h : i < width) : segment[i]! = x[start + i]! := by
    subst segment
    rw [getElem!_pos _ _ (by omega), getElem!_pos _ _ (by omega), ByteArray.getElem_extract]
  suffices ∀ n ≤ width, indexWord segment 0 n = indexWord x start n from this _ (Nat.le_refl _)
  intro n
  induction n with
  | zero => simp [indexWord]
  | succ n ih =>
    intro h
    rw [indexWord_succ, indexWord_succ, ih (by omega), Nat.zero_add, same n (by omega)]

end SafeVote.Sig.SlhDsa
