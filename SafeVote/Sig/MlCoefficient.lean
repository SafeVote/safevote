import SafeVote.Sig.MlShake

/-! The integer interpretation of a three-byte draw in FIPS 204 Algorithms
14 and 30, including rejection and the position of the following draw. -/
namespace SafeVote.Sig.MlSpec

def coefficient (b0 b1 b2 : UInt8) : Option Nat :=
  let value := (b0.toNat + 256 * b1.toNat + 65536 * b2.toNat) % 2^23
  if value < 8380417 then some value else none

theorem coefficient_eq (b0 b1 b2 : UInt8) :
    MlDsa.CoeffFromThreeBytes b0 b1 b2 = coefficient b0 b1 b2 := by
  have h0 := b0.toNat_lt
  have h1 := b1.toNat_lt
  have h2 := b2.toNat_lt
  apply congrArg (fun z : Nat => if z < 8380417 then some z else none)
  change 65536 * (if b2 > 127 then b2 - 128 else b2).toNat + 256 * b1.toNat + b0.toNat =
    (b0.toNat + 256 * b1.toNat + 65536 * b2.toNat) % 8388608
  by_cases hi : b2 > 127
  · rw [ite_eq_left hi]
    have bound : 128 ≤ b2.toNat := hi
    have sub : (b2 - 128).toNat = b2.toNat - 128 := UInt8.toNat_sub_of_le _ _ bound
    rw [sub]
    omega
  · rw [ite_eq_right hi]
    have bound : b2.toNat ≤ 127 := Nat.le_of_not_gt hi
    omega

def draw (M : ByteArray) (i : Nat) : Option Nat :=
  let byte := KeccakSpec.streamByte (KeccakSpec.absorb 168 M) 168
  coefficient (byte (3*i)) (byte (3*i+1)) (byte (3*i+2))

theorem draw_eq (M : ByteArray) (i : Nat) (s : Keccak.Sponge)
    (h : KeccakSpec.Cursor (KeccakSpec.absorb 168 M) 168 (3*i) s) :
    (MlDsa.coefficientDraw s).1 = draw M i ∧
    KeccakSpec.Cursor (KeccakSpec.absorb 168 M) 168 (3*(i+1)) (MlDsa.coefficientDraw s).2 := by
  obtain ⟨bytes, cursor⟩ := MlShake.coefficientDraw_eq M h
  exact ⟨bytes.trans (coefficient_eq ..), by simpa [Nat.mul_add] using cursor⟩

end SafeVote.Sig.MlSpec
