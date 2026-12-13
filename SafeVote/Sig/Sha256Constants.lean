import SafeVote.Sig.Sha512Initial
import SafeVote.Sig.Sha256Spec

/-! SHA-256 uses the first 32 fractional bits of the same prime roots
that supply the 64-bit SHA-512 words (FIPS 180-4 §§4.2.2–3 and 5.3.3–5). -/
namespace SafeVote.Sig.Sha256Spec
open Sha512Spec

theorem roundK_high32 : ∀ i : Fin 64, Hash.Sha256.Spec.K[i.val] =
    (roundK i.val).extractLsb' 32 32 := by decide +kernel

theorem initial_high32 : ∀ i : Fin 8, Hash.Sha256.Spec.H0[i.val] =
    (initialWord initial512 i).extractLsb' 32 32 := by decide +kernel

/-- The round word is the upper half of a 64-bit fractional word certified
by consecutive cubes for the prime at the same index. -/
theorem roundK_prime_bits (i : Fin 64) : ∃ (w : BitVec 64) (whole : Fin 8),
    Hash.Sha256.Spec.K[i.val] = w.extractLsb' 32 32 ∧
    cubeBounds roundPrimes[i.val]! whole.val w.toNat := by
  obtain ⟨whole, bounds⟩ := roundK_cube_bounds i.val (Nat.lt_trans i.isLt (by decide))
  exact ⟨roundK i.val, whole, roundK_high32 i, bounds⟩

/-- The initial word is the upper half of a 64-bit fractional word certified
by consecutive squares for the prime at the same index. -/
theorem initial_prime_bits (i : Fin 8) : ∃ w : BitVec 64,
    Hash.Sha256.Spec.H0[i.val] = w.extractLsb' 32 32 ∧
    squareBounds roundPrimes[i.val]! w :=
  ⟨initialWord initial512 i, initial_high32 i, initial512_square_bounds i⟩

end SafeVote.Sig.Sha256Spec
