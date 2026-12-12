import SafeVote.Sig.Sha512

/-! Byte-aligned messages under FIPS 180-4 §§5.1.2, 6.4, 6.5.
    https://doi.org/10.6028/NIST.FIPS.180-4 -/

namespace SafeVote.Sig.Sha512Padding

open Sha512

/-- The 16 base-256 digits of the bit length, most significant first. -/
def LengthField (bits : Nat) (field : ByteArray) : Prop :=
  bits < 2^128 ∧ field.size = 16 ∧
    ∀ (i : Nat) (h : i < field.size),
      field[i].toNat = bits / 256^(15 - i) % 256

/-- The marker contributes the first seven zero bits. The complete zero run
    must be the shortest one that places the length field at bit 896. -/
def Padding (message padded : ByteArray) : Prop :=
  ∃ (zeros : Nat) (field : ByteArray),
    padded = message ++ ⟨#[0x80]⟩ ++ ⟨Array.replicate zeros 0⟩ ++ field ∧
    (8 * message.size + 1 + (7 + 8 * zeros)) % 1024 = 896 ∧
    (∀ k, (8 * message.size + 1 + k) % 1024 = 896 → 7 + 8 * zeros ≤ k) ∧
    LengthField (8 * message.size) field

private theorem endian_size (width n : Nat) : (bigEndian width n).size = width := by
  simp [bigEndian, ByteArray.size]

theorem length_field (n : Nat) (h : n < 2^128) : LengthField n (bigEndian 16 n) := by
  refine ⟨h, endian_size _ _, ?_⟩
  intro i hi
  have hidx : i < 16 := (endian_size 16 n) ▸ hi
  change UInt8.toNat
    (((Array.range 16).map fun j => (n >>> (8 * (15 - j))).toUInt8)[i]'(by simpa using hidx)) = _
  simp only [Array.getElem_map, Array.getElem_range]
  change (n >>> (8 * (15 - i))) % 256 = _
  rw [Nat.shiftRight_eq_div_pow]
  rw [Nat.pow_mul]

theorem pad_fips (message : ByteArray) (h : 8 * message.size < 2^128) :
    Padding message (pad message) := by
  let zeros := (111 + 128 - message.size % 128) % 128
  refine ⟨zeros, bigEndian 16 (8 * message.size), rfl, ?_, ?_, length_field _ h⟩
  · dsimp [zeros]
    omega
  · intro k hk
    dsimp [zeros]
    omega

theorem pad_block_size (message : ByteArray) : (pad message).size % 128 = 0 := by
  simp only [pad, ByteArray.size_append, endian_size]
  change (message.size + 1 + (⟨Array.replicate _ 0⟩ : ByteArray).size + 16) % 128 = 0
  simp only [ByteArray.size, Array.size_replicate]
  omega

theorem sha512_size (message : ByteArray) : (sha512 message).size = 64 := by
  simp only [sha512, bytes, List.foldl_cons, List.foldl_nil, ByteArray.size_append, endian_size]
  rfl

theorem sha384_size (message : ByteArray) : (sha384 message).size = 48 := by
  simp only [sha384, bytes, List.foldl_cons, List.foldl_nil, ByteArray.size_append, endian_size]
  rfl

end SafeVote.Sig.Sha512Padding
