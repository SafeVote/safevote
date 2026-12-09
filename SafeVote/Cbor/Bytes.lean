import SafeVote.Cbor

/-! # Ranges of a byte array

The decoder walks one input by position. These lemmas say what a range of the
input is when it is known to hold two byte strings one after the other, and
what a single position holds. -/

namespace SafeVote.Cbor

theorem push_eq_append (acc : ByteArray) (x : UInt8) :
    acc.push x = acc ++ ByteArray.empty.push x := by
  apply ByteArray.ext
  simp [ByteArray.data_push, ByteArray.data_append]

theorem size_one (x : UInt8) : (ByteArray.empty.push x).size = 1 := by
  simp [ByteArray.size_push]

theorem one_inj {x y : UInt8} (h : ByteArray.empty.push x = ByteArray.empty.push y) : x = y := by
  have := congrArg ByteArray.data h
  simpa [ByteArray.data_push] using this

theorem size_extract_of_le {bs : ByteArray} {i k : Nat} (hk : k ≤ bs.size) :
    (bs.extract i k).size = k - i := by
  rw [ByteArray.size_extract]
  omega

theorem extract_split {bs : ByteArray} {i j k : Nat} (hij : i ≤ j) (hjk : j ≤ k) :
    bs.extract i k = bs.extract i j ++ bs.extract j k :=
  ByteArray.extract_eq_extract_append_extract j hij hjk

/-- A range that reads as `a` then `b` is cut `a.size` bytes after its start. -/
theorem extract_eq_append {bs a b : ByteArray} {i k : Nat} (hik : i ≤ k) (hk : k ≤ bs.size)
    (h : bs.extract i k = a ++ b) :
    bs.extract i (i + a.size) = a ∧ bs.extract (i + a.size) k = b := by
  have hsize : k - i = a.size + b.size := by
    rw [← size_extract_of_le hk, h, ByteArray.size_append]
  have hcut : i + a.size ≤ k := by omega
  rw [extract_split (Nat.le_add_right i a.size) hcut] at h
  have hleft : bs.extract i (i + a.size) = a :=
    ByteArray.append_inj_left h (by rw [size_extract_of_le (Nat.le_trans hcut hk)]; omega)
  rw [hleft] at h
  exact ⟨hleft, (ByteArray.append_right_inj a).mp h⟩

theorem byte_eq {bs : ByteArray} {i : Nat} (h : i < bs.size) : byte bs i = bs[i] := by
  simp only [byte, h, ↓reduceDIte]

theorem extract_one {bs : ByteArray} {i : Nat} (h : i < bs.size) :
    bs.extract i (i + 1) = ByteArray.empty.push (byte bs i) := by
  apply ByteArray.ext
  rw [byte_eq h, ByteArray.data_extract, ByteArray.data_push, ByteArray.getElem_eq_getElem_data]
  apply Array.ext
  · simp only [Array.size_extract, ByteArray.size_data, ByteArray.data_empty, Array.size_push,
      Array.size_empty]
    omega
  · intro j h₁ h₂
    simp only [ByteArray.data_empty, Array.size_push, Array.size_empty] at h₂
    obtain rfl : j = 0 := by omega
    simp

end SafeVote.Cbor
