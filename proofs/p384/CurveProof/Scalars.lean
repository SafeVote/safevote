import CurveProof.Primes
import SafeVote.Profile.P384
import Mathlib.FieldTheory.Finite.Basic

/-! Scalar arithmetic for the runtime P-384 suite. -/
namespace CurveProof.Scalars

open SafeVote.Profile.P384 (suite)

theorem one_lt_q : 1 < suite.q := n_prime.one_lt

/-- The verifier's exponentiation by q − 2 inverts every nonzero reduced scalar. -/
theorem inverse (x : Nat) (pos : 0 < x) (lt : x < suite.q) :
    x * Nat.powMod x (suite.q - 2) suite.q % suite.q = 1 := by
  have prime : Nat.Prime suite.q := n_prime
  have coprime := (Nat.coprime_of_lt_prime (Nat.ne_of_gt pos) lt prime).symm
  have fermat := Nat.ModEq.pow_card_sub_one_eq_one prime coprime
  have exponent : suite.q - 1 = (suite.q - 2) + 1 := by
    have := one_lt_q
    omega
  change x ^ (suite.q - 1) % suite.q = 1 % suite.q at fermat
  rw [exponent, pow_succ', Nat.mod_eq_of_lt one_lt_q] at fermat
  simpa only [Nat.powMod_def, Nat.mul_mod_mod] using fermat

theorem q_fits : suite.q ≤ 256 ^ suite.scalarBytes := by decide +kernel

end CurveProof.Scalars
