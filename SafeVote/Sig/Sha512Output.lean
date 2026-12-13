import SafeVote.Sig.Sha512State

/-! SHA-512 serializes eight state words in order. SHA-384 takes the
leftmost six words of its own final state. -/
namespace SafeVote.Sig.Sha512Spec

/-- The eight base-256 digits of a word, most significant digit first. -/
private def wordBytes (w : BitVec 64) : ByteArray :=
  ⟨Array.ofFn fun (i : Fin 8) => (w.toNat / 256 ^ (7 - i.val)).toUInt8⟩

def output384 (s : State) : ByteArray :=
  wordBytes s.a ++ wordBytes s.b ++ wordBytes s.c ++ wordBytes s.d ++ wordBytes s.e ++ wordBytes s.f

def output512 (s : State) : ByteArray :=
  output384 s ++ wordBytes s.g ++ wordBytes s.h

private theorem word_eq (w : UInt64) : Sha512.bigEndian 8 w.toNat = wordBytes w.toBitVec := by
  apply ByteArray.ext_getElem
  · simp [Sha512.bigEndian, wordBytes, ByteArray.size]
  · intro i hi hj
    have hidx : i < 8 := by simpa [wordBytes, ByteArray.size] using hj
    change (((Array.range 8).map fun k => (w.toNat >>> (8 * (7 - k))).toUInt8)[i]'(by simpa using hidx)) =
      ((Array.ofFn fun (k : Fin 8) => (w.toNat / 256 ^ (7 - k.val)).toUInt8)[i]'(by simpa using hidx))
    simp only [Array.getElem_map, Array.getElem_range, Array.getElem_ofFn, Nat.shiftRight_eq_div_pow,
      Nat.pow_mul]

theorem output512_eq (v : Sha512.Words) :
    Sha512.bytes [v.a,v.b,v.c,v.d,v.e,v.f,v.g,v.h] = output512 (view v) := by
  simp [Sha512.bytes, view, output512, output384, word_eq, ByteArray.append_assoc]

theorem output384_eq (v : Sha512.Words) :
    Sha512.bytes [v.a,v.b,v.c,v.d,v.e,v.f] = output384 (view v) := by
  simp [Sha512.bytes, view, output384, word_eq, ByteArray.append_assoc]

end SafeVote.Sig.Sha512Spec
