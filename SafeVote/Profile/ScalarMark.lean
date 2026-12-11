import SafeVote.Profile.Scalar256
import SafeVote.Profile.Parameters

/-! # Encode a bounded mark as a 32-byte scalar

The caller proves the mark fits before encoding. After a single conversion to
UInt64 the two big-endian limbs use only fixed shifts and narrowing casts. -/

namespace SafeVote.Profile.Scalar256

private def markBytes (w : UInt64) : ByteArray :=
  zeros 24 ++ (ElectionGuard.be32 (w >>> 32).toUInt32 ++ ElectionGuard.be32 w.toUInt32)

private theorem num_words (hi lo : UInt32) :
    num (ElectionGuard.be32 hi ++ ElectionGuard.be32 lo) = hi.toNat * 2^32 + lo.toNat := by
  simpa only [limbBytes, limbValue, List.foldl_toArray', List.foldl_cons, List.foldl_nil,
    ByteArray.empty_append, Nat.zero_mul, Nat.zero_add, Nat.reducePow] using num_limbBytes #[hi, lo]

private theorem markBytes_val (w : UInt64) : num (markBytes w) = w.toNat := by
  have pad (b : ByteArray) : num (zeros 24 ++ b) = num b := by
    rw [num, ByteArray.data_append, Array.foldl_append]
    rfl
  rw [markBytes, pad, num_words]
  have := w.toNat_lt
  simp only [UInt64.toNat_toUInt32, UInt64.toNat_shiftRight, Nat.shiftRight_eq_div_pow,
    UInt64.toNat_ofNat, Nat.reducePow, Nat.reduceMod]
  omega

def ofMark (m : Nat) (h : m < 2^64) : Scalar256 :=
  ⟨markBytes m.toUInt64, by
    simp only [markBytes, ByteArray.size_append]
    rfl, by
    rw [markBytes_val, Nat.toUInt64_eq, UInt64.toNat_ofNat', Nat.mod_eq_of_lt h, q_value]
    omega⟩

theorem ofMark_val (m : Nat) (h : m < 2^64) : (ofMark m h).val = m := by
  rw [val, ofMark, markBytes_val, Nat.toUInt64_eq, UInt64.toNat_ofNat', Nat.mod_eq_of_lt h]

end SafeVote.Profile.Scalar256
