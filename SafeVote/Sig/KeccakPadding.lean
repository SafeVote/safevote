import SafeVote.Sig.Keccak

/-! FIPS 202 §6.2 and Appendix B.2, Table 6. The SHAKE suffix 1111
and pad10*1 are packed into bytes least-significant bit first. -/
namespace SafeVote.Sig.KeccakSpec

/-- SHAKE padding bytes, in stream order. The two delimiters share the byte
0x9F when the rate block has exactly one byte left. -/
def padding (r m : Nat) : ByteArray :=
  let n := r - m % r
  ⟨Array.ofFn fun i : Fin n =>
    if i.val = 0 then (if n = 1 then 0x9F else 0x1F)
    else if i.val = n - 1 then 0x80 else 0⟩

theorem padding_size (r m : Nat) : (padding r m).size = r - m % r := by
  simp [padding, ByteArray.size]

theorem padding_aligned (r m : Nat) (h : 0 < r) : (m + (padding r m).size) % r = 0 := by
  rw [padding_size,Nat.add_mod, Nat.add_mod_mod]
  rw [Nat.add_sub_of_le (Nat.le_of_lt (Nat.mod_lt m h)), Nat.mod_self]

theorem pad_eq (r m : Nat) (h : 0 < r) : Keccak.pad 0x1F r m = padding r m := by
  let n := r - m % r
  have positive : 0 < n := Nat.sub_pos_of_lt (Nat.mod_lt m h)
  let first : ByteArray := ⟨(Array.replicate n (0 : UInt8)).set! 0 0x1F⟩
  have last : n - 1 < first.size := by simp [first,ByteArray.size]; omega
  have byte : first[n-1]! = (if n = 1 then 0x1F else 0) := by
    rw [getElem!_pos first _ last]
    change ((Array.replicate n (0 : UInt8)).set! 0 0x1F)[n-1] = _
    have atEnd : 0 = n - 1 ↔ n = 1 := by omega
    simp (disch := (simp; omega)) [Array.getElem_setIfInBounds, atEnd]
  change first.set! (n-1) (first[n-1]! ||| 0x80) = _
  rw [byte]
  apply ByteArray.ext
  apply Array.ext
  · simp [padding,first,ByteArray.set!,n]
  · intro i _ hi
    have ilt : i < n := by simpa only [padding, Array.size_ofFn] using hi
    simp only [padding, show r - m % r = n from rfl, first,ByteArray.set!,
      Array.set!_eq_setIfInBounds, Array.getElem_ofFn]
    simp (disch := (simp; omega)) only [Array.getElem_setIfInBounds, Array.getElem_replicate]
    by_cases one : n = 1
    · have zero : i = 0 := by omega
      simp [one,zero]
    · by_cases zero : i = 0
      · have sep : n - 1 ≠ 0 := by omega
        simp [one,zero,sep]
      · by_cases tail : i = n - 1
        · simp [one,zero,tail.symm]
        · simp [zero,Ne.symm zero,tail,Ne.symm tail]

end SafeVote.Sig.KeccakSpec
