import SafeVote.Sig.SlhBytes
import SafeVote.Sig.SlhIndex

/-! FIPS 205 address fields. Offsets count bytes from the start of the address
and integers occupy fixed-width, most-significant-byte-first fields. -/
namespace SafeVote.Sig.SlhSpec

def SetLayerAddress (a : ByteArray) (layer : Nat) : ByteArray :=
  octets layer 4 ++ a.extract 4 32

def SetTreeAddress (a : ByteArray) (tree : Nat) : ByteArray :=
  a.extract 0 4 ++ octets tree 12 ++ a.extract 16 32

def SetTypeAndClear (a : ByteArray) (t : Nat) : ByteArray :=
  a.extract 0 16 ++ octets t 4 ++ octets 0 12

def SetKeyPairAddress (a : ByteArray) (key : Nat) : ByteArray :=
  a.extract 0 20 ++ octets key 4 ++ a.extract 24 32

def SetChainAddress (a : ByteArray) (chain : Nat) : ByteArray :=
  a.extract 0 24 ++ octets chain 4 ++ a.extract 28 32

def SetTreeHeight (a : ByteArray) (height : Nat) : ByteArray :=
  SetChainAddress a height

def SetHashAddress (a : ByteArray) (hash : Nat) : ByteArray :=
  a.extract 0 28 ++ octets hash 4

def SetTreeIndex (a : ByteArray) (index : Nat) : ByteArray :=
  SetHashAddress a index

def GetKeyPairAddress (a : ByteArray) : Nat := SlhDsa.indexWord a 20 4

def GetTreeIndex (a : ByteArray) : Nat := SlhDsa.indexWord a 28 4

theorem setLayerAddress_eq (a : ByteArray) (n : Nat) : SlhDsa.setLayerAddress a n = SetLayerAddress a n := by
  simp only [SlhDsa.setLayerAddress, SetLayerAddress, toByte_eq]

theorem setTreeAddress_eq (a : ByteArray) (n : Nat) : SlhDsa.setTreeAddress a n = SetTreeAddress a n := by
  simp only [SlhDsa.setTreeAddress, SetTreeAddress, toByte_eq]

theorem setTypeAndClear_eq (a : ByteArray) (n : Nat) : SlhDsa.setTypeAndClear a n = SetTypeAndClear a n := by
  simp only [SlhDsa.setTypeAndClear, SetTypeAndClear, toByte_eq]

theorem setKeyPairAddress_eq (a : ByteArray) (n : Nat) : SlhDsa.setKeyPairAddress a n = SetKeyPairAddress a n := by
  simp only [SlhDsa.setKeyPairAddress, SetKeyPairAddress, toByte_eq]

theorem setChainAddress_eq (a : ByteArray) (n : Nat) : SlhDsa.setChainAddress a n = SetChainAddress a n := by
  simp only [SlhDsa.setChainAddress, SetChainAddress, toByte_eq]

theorem setTreeHeight_eq (a : ByteArray) (n : Nat) : SlhDsa.setTreeHeight a n = SetTreeHeight a n := by
  exact setChainAddress_eq a n

theorem setHashAddress_eq (a : ByteArray) (n : Nat) : SlhDsa.setHashAddress a n = SetHashAddress a n := by
  simp only [SlhDsa.setHashAddress, SetHashAddress, toByte_eq]

theorem setTreeIndex_eq (a : ByteArray) (n : Nat) : SlhDsa.setTreeIndex a n = SetTreeIndex a n := by
  exact setHashAddress_eq a n

/-- The bounded slice and the in-place byte interval agree, including at indices
outside a short input, where both Lean byte reads have their default value. -/
private theorem readField (a : ByteArray) (offset width : Nat) :
    SlhDsa.toInt (a.extract offset (offset+width)) width = SlhDsa.indexWord a offset width := by
  let field := a.extract offset (offset+width)
  have same (j : Nat) (hj : j < width) : field[j]! = a[offset+j]! := by
    by_cases inside : offset + j < a.size
    · have fits : j < field.size := by simp only [field, ByteArray.size_extract]; omega
      rw [getElem!_pos field j fits, getElem!_pos a (offset+j) inside]
      exact ByteArray.getElem_extract _
    · have outside : ¬ j < field.size := by simp only [field, ByteArray.size_extract]; omega
      rw [getElem!_neg field j outside, getElem!_neg a (offset+j) inside]
  have prefixEq (k : Nat) (_ : k ≤ width) :
      SlhDsa.indexWord field 0 k = SlhDsa.indexWord a offset k := by
    induction k with
    | zero => rfl
    | succ k ih =>
      simp only [SlhDsa.indexWord, List.range_succ, List.foldl_append, List.foldl_cons,
        List.foldl_nil, Nat.zero_add] at *
      rw [ih (by omega), same k (by omega)]
  calc
    SlhDsa.toInt _ width = SlhDsa.indexWord field 0 width := by
      simp [field, SlhDsa.toInt, SlhDsa.indexWord, List.range_eq_range']
    _ = _ := prefixEq width (Nat.le_refl _)

theorem getKeyPairAddress_eq (a : ByteArray) : SlhDsa.getKeyPairAddress a = GetKeyPairAddress a :=
  readField a 20 4

theorem getTreeIndex_eq (a : ByteArray) : SlhDsa.getTreeIndex a = GetTreeIndex a :=
  readField a 28 4

end SafeVote.Sig.SlhSpec
