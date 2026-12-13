import SafeVote.Sig.MlDsa
import SafeVote.Sig.KeccakSpec

/-! FIPS 204 §3.7 and Algorithm 30 use bytes from a continuous SHAKE
stream. A rejected coefficient consumes the same three bytes as an accepted one. -/
namespace SafeVote.Sig.MlShake
open KeccakSpec

theorem H_eq (M : ByteArray) (d : Nat) : MlDsa.H M d = shake256 M d :=
  shake256_eq M d

theorem H_absorb (M : ByteArray) : Cursor (absorb 136 M) 136 0 (MlDsa.H.absorb M) :=
  start256 M

theorem G_absorb (M : ByteArray) : Cursor (absorb 168 M) 168 0 (MlDsa.G.absorb M) :=
  start128 M

/-- The sampled coefficient and the next cursor agree with a single SHAKE128
stream, including when a three-byte draw crosses a permutation boundary. -/
theorem coefficientDraw_eq (M : ByteArray) {n : Nat} {s : Keccak.Sponge}
    (h : Cursor (absorb 168 M) 168 n s) :
    let byte := streamByte (absorb 168 M) 168
    (MlDsa.coefficientDraw s).1 = MlDsa.CoeffFromThreeBytes (byte n) (byte (n+1)) (byte (n+2)) ∧
    Cursor (absorb 168 M) 168 (n+3) (MlDsa.coefficientDraw s).2 := by
  obtain ⟨bytes, cursor⟩ := squeeze_view (by decide) (by decide) h 3
  change MlDsa.CoeffFromThreeBytes (s.squeeze 3).1[0]! (s.squeeze 3).1[1]!
    (s.squeeze 3).1[2]! = _ ∧ Cursor _ _ _ (s.squeeze 3).2
  refine ⟨?_, cursor⟩
  rw [bytes]
  simp [output, show List.range 3 = [0,1,2] by decide, List.toByteArray]
  rfl

end SafeVote.Sig.MlShake
