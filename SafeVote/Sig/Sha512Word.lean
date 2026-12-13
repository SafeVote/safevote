import SafeVote.Sig.Sha512

/-! FIPS 180-4 §§3.1 and 5.2.2 read each consecutive group of eight bytes
of a SHA-384 or SHA-512 block as one 64-bit word, most significant first. -/
namespace SafeVote.Sig.Sha512Spec

/-- Concatenate the eight input bytes in message order. -/
def readWord (P : ByteArray) (off : Nat) : BitVec 64 :=
  P[off]!.toBitVec ++ P[off+1]!.toBitVec ++ P[off+2]!.toBitVec ++ P[off+3]!.toBitVec ++
    P[off+4]!.toBitVec ++ P[off+5]!.toBitVec ++ P[off+6]!.toBitVec ++ P[off+7]!.toBitVec

/-- The runtime shift-and-OR loop reads exactly the specified word at every complete offset. -/
theorem word_eq (P : ByteArray) (off : Nat) (_h : off + 8 ≤ P.size) :
    (Sha512.word P off).toBitVec = readWord P off := by
  let step (a : UInt64) (i : Nat) := (a <<< 8) ||| P[off+i]!.toUInt64
  rw [← BitVec.setWidth_eq (readWord P off)]
  simp only [Sha512.word, Std.Legacy.Range.forIn_eq_forIn_range']
  change (step (step (step (step (step (step (step (step 0 0) 1) 2) 3) 4) 5) 6) 7).toBitVec =
    (readWord P off).setWidth 64
  simp only [step, readWord, BitVec.setWidth_append_eq_shiftLeft_setWidth_or, UInt64.toBitVec_or,
    UInt64.toBitVec_shiftLeft, UInt8.toBitVec_toUInt64, Nat.add_zero]
  simp only [show ((0 : UInt64).toBitVec <<< ((8 : UInt64).toBitVec % 64)) = 0#64 by decide,
    BitVec.zero_or]
  rfl

end SafeVote.Sig.Sha512Spec
