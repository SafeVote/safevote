import SafeVote.Sig.MlDsa

/-! FIPS 204 Algorithm 12. At byte index j, the first available entry
has weight one and the next seven entries have successively doubled weights. -/
namespace SafeVote.Sig.MlSpec

private def prefixByte (bits : Array Nat) (n j : Nat) : UInt8 :=
  let count := min 8 (n - 8*j)
  (((List.range count).map (fun k => bits[8*j+k]! * 2^k)).sum).toUInt8

def packedByte (bits : Array Nat) (j : Nat) : UInt8 :=
  prefixByte bits bits.size j

def packBytes (bits : Array Nat) : ByteArray :=
  ⟨(Array.range ((bits.size+7)/8)).map (packedByte bits)⟩

private theorem prefix_next (bits : Array Nat) (n j : Nat) :
    prefixByte bits (n+1) j =
      if n/8 = j then prefixByte bits n j + (bits[n]! * 2^(n%8)).toUInt8 else prefixByte bits n j := by
  unfold prefixByte
  split
  · rename_i same
    have pos : min 8 (n-8*j) = n%8 := by omega
    have succ : min 8 (n+1-8*j) = n%8+1 := by omega
    simp [pos, succ, List.range_succ, List.sum_append, show 8*j+n%8 = n by omega,
      Nat.toUInt8, UInt8.ofNat_add]
  · rename_i other
    rw [show min 8 (n+1-8*j) = min 8 (n-8*j) by omega]

private def addEntry (bits : Array Nat) (i : Nat) (z : ByteArray) : ByteArray :=
  z.set! (i/8) (z[i/8]! + (bits[i]! * 2^(i%8)).toUInt8)

private def Prefix (bits : Array Nat) (n : Nat) (z : ByteArray) : Prop :=
  z.size = (bits.size+7)/8 ∧ ∀ j, j < z.size → z[j]! = prefixByte bits n j

private theorem prefix_step {bits : Array Nat} {i : Nat} {z : ByteArray}
    (h : Prefix bits i z) (hi : i < bits.size) : Prefix bits (i+1) (addEntry bits i z) := by
  obtain ⟨size, bytes⟩ := h
  have inside : i/8 < z.size := by omega
  constructor
  · simpa [addEntry] using size
  · intro j hj
    simp only [addEntry, ByteArray.size_set!] at hj
    rw [addEntry, ByteArray.getElem!_set! _ _ _ _ inside, prefix_next]
    split <;> rename_i same
    · subst j; rw [bytes _ inside]
    · exact bytes _ hj

private theorem visit (bits : Array Nat) (n start : Nat) (z : ByteArray)
    (h : Prefix bits start z) (endAt : start+n = bits.size) :
    Prefix bits bits.size ((forIn (m := Id) (List.range' start n) z
      (fun i acc => pure (.yield (addEntry bits i acc)))).run) := by
  induction n generalizing start z with
  | zero => simpa using endAt ▸ h
  | succ n ih =>
    rw [List.range'_succ, List.forIn_cons]
    exact ih (start+1) _ (prefix_step h (by omega)) (by omega)

theorem bitsToBytes_eq (bits : Array Nat) : MlDsa.BitsToBytes bits = packBytes bits := by
  let z : ByteArray := ⟨Array.replicate ((bits.size+7)/8) 0⟩
  have start : Prefix bits 0 z := by
    constructor
    · simp [z, ByteArray.size]
    · intro j hj
      have bound : j < (bits.size+7)/8 := by simpa [z, ByteArray.size] using hj
      rw [getElem!_pos z j hj]
      change (Array.replicate ((bits.size+7)/8) (0 : UInt8))[j]'(by simpa using bound) = _
      simp [prefixByte]
  have correct : Prefix bits bits.size (MlDsa.BitsToBytes bits) := by
    simp only [MlDsa.BitsToBytes, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size]
    simpa [addEntry, z] using visit bits bits.size 0 z start (by omega)
  obtain ⟨size, bytes⟩ := correct
  apply ByteArray.ext_getElem
  · exact size.trans (by simp [packBytes, ByteArray.size])
  · intro j hj hj'
    rw [← getElem!_pos (MlDsa.BitsToBytes bits) j hj, bytes _ hj]
    change packedByte bits j = ((Array.range ((bits.size+7)/8)).map (packedByte bits))[j]'(by simpa [packBytes, ByteArray.size] using hj')
    simp

end SafeVote.Sig.MlSpec
