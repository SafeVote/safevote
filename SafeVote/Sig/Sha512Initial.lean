import SafeVote.Sig.Sha512State
import SafeVote.Sig.Sha512Constants

/-! Initial chaining values from FIPS 180-4 §§5.3.4–5.3.5. Each word is
    certified against consecutive integer squares, using the ordered prime
    table checked by `roundPrimes_enumerated`. -/
namespace SafeVote.Sig.Sha512Spec

def initial384 : State :=
  ⟨0xcbbb9d5dc1059ed8, 0x629a292a367cd507, 0x9159015a3070dd17, 0x152fecd8f70e5939,
   0x67332667ffc00b31, 0x8eb44a8768581511, 0xdb0c2e0d64f98fa7, 0x47b5481dbefa4fa4⟩

def initial512 : State :=
  ⟨0x6a09e667f3bcc908, 0xbb67ae8584caa73b, 0x3c6ef372fe94f82b, 0xa54ff53a5f1d36f1,
   0x510e527fade682d1, 0x9b05688c2b3e6c1f, 0x1f83d9abfb41bd6b, 0x5be0cd19137e2179⟩

theorem initial384_eq : view Sha512.sha384H0 = initial384 := rfl
theorem initial512_eq : view Sha512.sha512H0 = initial512 := rfl

/-- FIPS word order, H₀ through H₇. -/
def initialWord (s : State) (i : Fin 8) : BitVec 64 :=
  #[s.a, s.b, s.c, s.d, s.e, s.f, s.g, s.h][i.val]

/-- The integral and fractional parts concatenate to the floor of
    `2^64 * √prime` exactly when these two square bounds hold. -/
def squareBounds (prime : Nat) (fraction : BitVec 64) : Prop :=
  let r := prime.sqrt * 2 ^ 64 + fraction.toNat
  r ^ 2 ≤ prime * 2 ^ 128 ∧ prime * 2 ^ 128 < (r + 1) ^ 2

theorem initial384_square_bounds : ∀ i : Fin 8,
    squareBounds roundPrimes[i.val + 8]! (initialWord initial384 i) := by
  unfold squareBounds
  decide +kernel

theorem initial512_square_bounds : ∀ i : Fin 8,
    squareBounds roundPrimes[i.val]! (initialWord initial512 i) := by
  unfold squareBounds
  decide +kernel

end SafeVote.Sig.Sha512Spec
