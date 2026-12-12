import SafeVote.Sig.SlhDsa

/-! The 22-byte address used by the SHA-2 instances in FIPS 205 §11.2,
Figure 18 and Table 3. The three shortened integer fields have zero high
bytes for addresses within the widths in Figure 18. -/
namespace SafeVote.Sig.SlhDsa

private def padding (n : Nat) : Bytes := ⟨Array.replicate n 0⟩

/-- Expand the Figure 18 encoding by restoring the high bytes of the layer
address, tree address and address type. -/
def expandAddress (c : Bytes) : Address :=
  padding 3 ++ c.extract 0 1 ++ padding 4 ++ c.extract 1 9 ++ padding 3 ++
    c.extract 9 22

/-- The dropped bytes encode zero in the high positions of each integer. -/
def Compressible (a : Address) : Prop :=
  a.size = 32 ∧ a.extract 0 3 = padding 3 ∧ a.extract 4 8 = padding 4 ∧
    a.extract 16 19 = padding 3

private theorem empty_slice (a : Bytes) (i j : Nat) (h : min j a.size ≤ i) :
    a.extract i j = ByteArray.empty := ByteArray.extract_eq_empty_iff.mpr h

private theorem whole_slice (a : Bytes) (j : Nat) (h : a.size ≤ j) :
    a.extract 0 j = a := by
  simpa [Nat.max_eq_left h] using ByteArray.extract_zero_max_size (a := a) (i := j)

private theorem padding_slice (n i j : Nat) (h : n ≤ i) :
    (padding n).extract i j = ByteArray.empty := by
  apply empty_slice
  simp [padding, ByteArray.size]
  omega

private theorem size_padding (n : Nat) : (padding n).size = n := by
  simp [padding, ByteArray.size]

theorem compressed_size (a : Address) (h : a.size = 32) : (compressed a).size = 22 := by
  simp [compressed, h]

private theorem compressed_fields (a : Address) (h : a.size = 32) :
    (compressed a).extract 0 1 = a.extract 3 4 ∧
    (compressed a).extract 1 9 = a.extract 8 16 ∧
    (compressed a).extract 9 22 = a.extract 19 32 := by
  simp (disch := omega) [compressed, ByteArray.extract_append,
    ByteArray.extract_extract, h, empty_slice]

/-- Every well-sized compressed address round-trips, regardless of its bytes. -/
theorem compressed_expand (c : Bytes) (h : c.size = 22) :
    compressed (expandAddress c) = c := by
  simp (disch := omega) [compressed, expandAddress, ByteArray.extract_append,
    ByteArray.extract_extract, size_padding, h, padding_slice, empty_slice]
  exact whole_slice _ _ (by omega)

/-- Expansion reconstructs a complete ordinary address with zero upper bytes. -/
theorem expand_compressible (c : Bytes) (h : c.size = 22) : Compressible (expandAddress c) := by
  simp (disch := first | omega | simp [size_padding]) [Compressible, expandAddress,
    ByteArray.extract_append, ByteArray.extract_extract, size_padding, h, empty_slice, whole_slice]

/-- Full addresses with zero upper bytes are recovered exactly. -/
theorem expand_compressed (a : Address) (h : Compressible a) :
    expandAddress (compressed a) = a := by
  obtain ⟨hs,h₁,h₂,h₃⟩ := h
  obtain ⟨layer,tree,tail⟩ := compressed_fields a hs
  calc
    _ = a.extract 0 3 ++ a.extract 3 4 ++ a.extract 4 8 ++ a.extract 8 16 ++
        a.extract 16 19 ++ a.extract 19 32 := by rw [expandAddress, layer, tree, tail, h₁, h₂, h₃]
    _ = a := by simpa using whole_slice a 32 (by omega)

theorem compressed_injective {a b : Address} (ha : Compressible a) (hb : Compressible b) :
    compressed a = compressed b ↔ a = b :=
  ⟨fun eq => (expand_compressed a ha).symm.trans
    ((congrArg expandAddress eq).trans (expand_compressed b hb)), congrArg compressed⟩

private theorem size_set (b : Bytes) (i : Nat) (v : UInt8) : (b.set! i v).size = b.size := by
  cases b
  simp [ByteArray.set!, ByteArray.size, Array.set!]

theorem toByte_size (x n : Nat) : (toByte x n).size = n := by
  let step (b : Nat × Bytes) (i : Nat) := (b.1 >>> 8, b.2.set! (n - 1 - i) (b.1 % 256).toUInt8)
  have count (xs : List Nat) (b : Nat × Bytes) : (xs.foldl step b).2.size = b.2.size := by
    induction xs generalizing b with
    | nil => rfl
    | cons i xs ih => exact (ih (step b i)).trans (size_set ..)
  have initial : (⟨Array.replicate n 0⟩ : Bytes).size = n := by simp [ByteArray.size]
  simpa [toByte, step] using (count (List.range' 0 n) (x, ⟨Array.replicate n 0⟩)).trans initial

private theorem word4_suffix (x : Nat) : (toByte x 4).extract 3 4 = toByte x 1 := by
  apply ByteArray.ext
  apply Array.toList_inj.mp
  simp [toByte, List.range'_succ, ByteArray.set!, List.extract_eq_take_drop]

private theorem word12_suffix (x : Nat) : (toByte x 12).extract 4 12 = toByte x 8 := by
  apply ByteArray.ext
  apply Array.toList_inj.mp
  simp [toByte, List.range'_succ, ByteArray.set!, List.extract_eq_take_drop]

-- Fixed slice bounds reduce to arithmetic on the input width and word lengths.
local macro "address_slices" : tactic => `(tactic|
  (simp (disch := first | omega | simp [toByte_size]) [compressed,
    ByteArray.extract_append, ByteArray.extract_extract, toByte_size, empty_slice,
    word4_suffix, word12_suffix, whole_slice, *]
   <;> try simp [← ByteArray.append_assoc]))

/-- Table 3's field-update rules agree with compressing the ordinary
32-byte updates of Table 1. -/
theorem compressed_setLayerAddress (a : Address) (h : a.size = 32) (i : Nat) :
    compressed (setLayerAddress a i) = toByte i 1 ++ (compressed a).extract 1 22 := by
  unfold setLayerAddress
  address_slices

theorem compressed_setTreeAddress (a : Address) (h : a.size = 32) (i : Nat) :
    compressed (setTreeAddress a i) =
      (compressed a).extract 0 1 ++ toByte i 8 ++ (compressed a).extract 9 22 := by
  unfold setTreeAddress
  address_slices
  simp [ByteArray.append_assoc]

theorem compressed_setTypeAndClear (a : Address) (h : a.size = 32) (i : Nat) :
    compressed (setTypeAndClear a i) =
      (compressed a).extract 0 9 ++ toByte i 1 ++ toByte 0 12 := by
  unfold setTypeAndClear
  address_slices

theorem compressed_setKeyPairAddress (a : Address) (h : a.size = 32) (i : Nat) :
    compressed (setKeyPairAddress a i) =
      (compressed a).extract 0 10 ++ toByte i 4 ++ (compressed a).extract 14 22 := by
  unfold setKeyPairAddress
  address_slices

theorem compressed_setChainAddress (a : Address) (h : a.size = 32) (i : Nat) :
    compressed (setChainAddress a i) =
      (compressed a).extract 0 14 ++ toByte i 4 ++ (compressed a).extract 18 22 := by
  unfold setChainAddress
  address_slices

theorem compressed_setHashAddress (a : Address) (h : a.size = 32) (i : Nat) :
    compressed (setHashAddress a i) = (compressed a).extract 0 18 ++ toByte i 4 := by
  unfold setHashAddress
  address_slices

theorem compressed_setTreeHeight (a : Address) (h : a.size = 32) (i : Nat) :
    compressed (setTreeHeight a i) =
      (compressed a).extract 0 14 ++ toByte i 4 ++ (compressed a).extract 18 22 :=
  compressed_setChainAddress a h i

theorem compressed_setTreeIndex (a : Address) (h : a.size = 32) (i : Nat) :
    compressed (setTreeIndex a i) = (compressed a).extract 0 18 ++ toByte i 4 :=
  compressed_setHashAddress a h i

theorem compressed_getKeyPairAddress (a : Address) (h : a.size = 32) :
    getKeyPairAddress a = toInt ((compressed a).extract 10 14) 4 := by
  unfold getKeyPairAddress
  address_slices

theorem compressed_getTreeIndex (a : Address) (h : a.size = 32) :
    getTreeIndex a = toInt ((compressed a).extract 18 22) 4 := by
  unfold getTreeIndex
  address_slices

end SafeVote.Sig.SlhDsa
