import CurveProof.EdNonSquare
import Mathlib.Tactic.LinearCombination

/-! The Ed25519 decoder's sign bit selects a unique affine x-coordinate at
the supplied y-coordinate. -/
namespace CurveProof.Ed
open SafeVote.Sig.Ed25519 (p)

theorem same_x {x a y : F} (hx : On x y) (ha : On a y)
    (parity : x.val % 2 = a.val % 2) : x = a := by
  unfold On at hx ha
  have product : x ^ 2 * (1 + D * y ^ 2) = a ^ 2 * (1 + D * y ^ 2) := by
    linear_combination ha - hx
  have square := mul_right_cancel₀ (decode_nonzero y) product
  rcases sq_eq_sq_iff_eq_or_eq_neg.mp square with same | neg
  · exact same
  · by_cases zero : a = 0
    · simpa [zero] using neg
    · rw [neg, ZMod.neg_val, ite_eq_right zero] at parity
      have bound := ZMod.val_lt a
      have odd : p % 2 = 1 := by decide +kernel
      omega

end CurveProof.Ed
