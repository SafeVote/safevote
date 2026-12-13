import SafeVote.Sig.Keccak

/-! The byte order of Keccak lanes in FIPS 202 §3.1.2 and Appendix B.1. -/
namespace SafeVote.Sig.KeccakSpec

/-- The first byte of a lane supplies its least significant eight bits. -/
def readLane (P : ByteArray) (off : Nat) : BitVec 64 :=
  P[off+7]!.toBitVec ++ (P[off+6]!.toBitVec ++ (P[off+5]!.toBitVec ++ (P[off+4]!.toBitVec ++
    (P[off+3]!.toBitVec ++ (P[off+2]!.toBitVec ++ (P[off+1]!.toBitVec ++ P[off]!.toBitVec))))))

private theorem reverse_or (a b c d e f g h : BitVec 64) :
    (((((((a ||| b) ||| c) ||| d) ||| e) ||| f) ||| g) ||| h) =
      h ||| (g ||| (f ||| (e ||| (d ||| (c ||| (b ||| a)))))) := by ac_rfl

theorem lane_eq (P : ByteArray) (off : Nat) (_h : off + 8 ≤ P.size) :
    (Keccak.laneAt P off).toBitVec = readLane P off := by
  let step (a : UInt64) (i : Nat) := a ||| (P[off+i]!.toUInt64 <<< (8*i).toUInt64)
  rw [← BitVec.setWidth_eq (readLane P off)]
  simp only [Keccak.laneAt, Std.Legacy.Range.forIn_eq_forIn_range']
  change (step (step (step (step (step (step (step (step 0 0) 1) 2) 3) 4) 5) 6) 7).toBitVec =
    (readLane P off).setWidth 64
  simp only [step, readLane, BitVec.setWidth_append_eq_shiftLeft_setWidth_or, UInt64.toBitVec_or,
    UInt64.toBitVec_shiftLeft, UInt8.toBitVec_toUInt64, Nat.add_zero, BitVec.shiftLeft_eq']
  simp only [show (0 : UInt64).toBitVec = 0#64 by rfl, BitVec.zero_or,
    show ((8*0 : Nat).toUInt64.toBitVec % 64).toNat = 0 by decide, BitVec.shiftLeft_zero]
  apply reverse_or

/-- Byte j is the eight-bit slice starting at bit 8j, numbered from the least significant bit. -/
def digit (x : BitVec 64) (j : Nat) : UInt8 := UInt8.ofBitVec (x.extractLsb' (8*j) 8)

theorem digit_eq (x : UInt64) (j : Nat) (hj : j < 8) :
    (x >>> (8*j).toUInt64).toUInt8 = digit x.toBitVec j := by
  apply UInt8.toBitVec_inj.mp
  simp only [digit, UInt64.toBitVec_toUInt8, UInt64.toBitVec_shiftRight, UInt8.toBitVec_ofBitVec,
    BitVec.ushiftRight_eq', BitVec.setWidth_ushiftRight_eq_extractLsb]
  congr 1
  simp [Nat.mod_eq_of_lt (show 8*j < 64 by omega), Nat.mod_eq_of_lt (show 8*j < 2^64 by omega)]

end SafeVote.Sig.KeccakSpec
