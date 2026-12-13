import SafeVote.Sig.KeccakInput
import SafeVote.Sig.KeccakOutput

/-! FIPS 202 §6.2 for byte strings. SHAKE128 absorbs 168 bytes per block.
SHAKE256 absorbs 136. Both read the requested prefix of the output stream. -/
namespace SafeVote.Sig.KeccakSpec

def shake128 (M : ByteArray) (d : Nat) : ByteArray := output (absorb 168 M) 168 0 d
def shake256 (M : ByteArray) (d : Nat) : ByteArray := output (absorb 136 M) 136 0 d

private theorem start (c r : Nat) (M : ByteArray) (hc : (1600-c)/8 = r)
    (hr : r = 136 ∨ r = 168) : Cursor (absorb r M) r 0 (Keccak.absorb c 0x1F M) :=
  ⟨hc, Nat.zero_le _, 0, by change 0 = r * 0 + 0; simp, absorb_view c r M hc hr⟩

theorem start128 (M : ByteArray) : Cursor (absorb 168 M) 168 0 (Keccak.absorb 256 0x1F M) :=
  start 256 168 M rfl (.inr rfl)

theorem start256 (M : ByteArray) : Cursor (absorb 136 M) 136 0 (Keccak.absorb 512 0x1F M) :=
  start 512 136 M rfl (.inl rfl)

theorem shake128_eq (M : ByteArray) (d : Nat) : Keccak.shake128 M d = shake128 M d :=
  (squeeze_view (by decide) (by decide) (start128 M) d).1

theorem shake256_eq (M : ByteArray) (d : Nat) : Keccak.shake256 M d = shake256 M d :=
  (squeeze_view (by decide) (by decide) (start256 M) d).1

end SafeVote.Sig.KeccakSpec
