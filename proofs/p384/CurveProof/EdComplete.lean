import CurveProof.EdNonSquare
import Mathlib.Tactic.LinearCombination
import Mathlib.Tactic.Ring

/-! The affine addition denominators on the edwards25519 curve are nonzero
for every pair of curve points, including points of small order. -/
namespace CurveProof.Ed

/-- Squaring either vanishing denominator would force one of two products to
    be ±1. Each supplies an explicit square root of D, using √(−1) in the
    negative case. No division by a coordinate is needed. -/
private theorem product_square_ne_one {x y u v : F} (h : On x y) (k : On u v) :
    (D * x * y * u * v) ^ 2 ≠ 1 := by
  intro square
  change y ^ 2 - x ^ 2 = 1 + D * x ^ 2 * y ^ 2 at h
  change v ^ 2 - u ^ 2 = 1 + D * u ^ 2 * v ^ 2 at k
  have factors : (D * x ^ 2 * v ^ 2 - 1) * (D * y ^ 2 * v ^ 2 + 1) = 0 := by
    linear_combination -(D * v ^ 2) * h + (D ^ 2 * x ^ 2 * y ^ 2 * v ^ 2) * k +
      (1 + D * v ^ 2) * square
  rcases mul_eq_zero.mp factors with left | right
  · apply D_nonsquare (D * x * v)
    linear_combination D * left
  · obtain ⟨i, hi⟩ := neg_one_square
    apply D_nonsquare (i * D * y * v)
    calc
      _ = i ^ 2 * D * (D * y ^ 2 * v ^ 2) := by ring
      _ = D := by rw [hi]; linear_combination -D * right

theorem complete {x y u v : F} (h : On x y) (k : On u v) :
    1 + D * x * y * u * v ≠ 0 ∧ 1 - D * x * y * u * v ≠ 0 := by
  have nontrivial := product_square_ne_one h k
  constructor
  · intro zero
    apply nontrivial
    have eq : D * x * y * u * v = -1 := by linear_combination zero
    rw [eq]
    ring
  · intro zero
    apply nontrivial
    have eq : D * x * y * u * v = 1 := by linear_combination -zero
    rw [eq]
    ring

end CurveProof.Ed
