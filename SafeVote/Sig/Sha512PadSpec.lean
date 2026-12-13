import SafeVote.Sig.Sha512Padding

/-! Arithmetic specification of byte-aligned FIPS 180-4 §5.1.2 padding. -/
namespace SafeVote.Sig.Sha512Spec

/-- Round the length of message, marker and 16-byte trailer up to a full
128-byte block. Emit the low sixteen base-256 digits of the bit length,
most significant first. -/
def padded (M : ByteArray) : ByteArray :=
  let required := M.size + 1 + 16
  let blocks := (required + 127) / 128
  let field : ByteArray := ⟨(Array.range 16).map fun i =>
    ((8 * M.size) / 256^(15 - i) % 256).toUInt8⟩
  M ++ ⟨#[0x80]⟩ ++ ⟨Array.replicate (128 * blocks - required) 0⟩ ++ field

theorem padded_eq (M : ByteArray) : Sha512.pad M = padded M := by
  have zeros : (111 + 128 - M.size % 128) % 128 =
      128 * ((M.size + 1 + 16 + 127) / 128) - (M.size + 1 + 16) := by omega
  have digit (i : Nat) :
      ((8 * M.size) >>> (8 * (15 - i))).toUInt8 =
      ((8 * M.size) / 256^(15 - i) % 256).toUInt8 := by
    apply UInt8.toNat_inj.mp
    change ((8 * M.size) >>> (8 * (15 - i))) % 256 = _ % 256
    rw [Nat.shiftRight_eq_div_pow, Nat.pow_mul, Nat.mod_mod]
  simp only [Sha512.pad, padded, Sha512.bigEndian, zeros, digit]

theorem padded_fips (M : ByteArray) (h : 8 * M.size < 2^128) :
    Sha512Padding.Padding M (padded M) :=
  padded_eq M ▸ Sha512Padding.pad_fips M h

end SafeVote.Sig.Sha512Spec
