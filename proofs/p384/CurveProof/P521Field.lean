import Mathlib.NumberTheory.LucasLehmer
import SafeVote.Sig.Ecdsa

namespace CurveProof.P521

set_option exponentiation.threshold 521 in
set_option maxRecDepth 2048 in
/-- The executable P-521 modulus is the Mersenne prime 2^521 − 1.
Mathlib's Lucas–Lehmer theorem certifies it after 519 modular squarings. -/
theorem p_prime : Nat.Prime SafeVote.Sig.Ecdsa.P521.p := by
  change Nat.Prime (mersenne 521)
  apply lucas_lehmer_sufficiency 521 (by decide)
  norm_num

end CurveProof.P521
