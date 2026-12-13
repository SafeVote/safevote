import CurveProof.Affine

/-! The four finite-input branches of the Mathlib short Weierstrass addition law,
written in the coordinates used by SafeVote's short Weierstrass formulas. -/
namespace CurveProof.Short
open WeierstrassCurve.Affine

variable (c : SafeVote.Sig.Ecdsa.Curve) [Fact (Nat.Prime c.p)]

private theorem neg_y (x y : Field c) : (curve c).negY x y = -y := by
  simp [curve, negY]

private theorem short_x (x x' l : Field c) : (curve c).addX x x' l = l ^ 2 - x - x' := by
  simp [curve, addX]

private theorem short_y (x x' y l : Field c) :
    (curve c).addY x x' y l = l * (x - (l ^ 2 - x - x')) - y := by
  rw [addY, neg_y, negAddY, short_x]
  ring

/-- Once the slope and output coordinates agree, Mathlib supplies both the
nonsingularity proof and the equality of points. -/
private theorem finite_sum {x y x' y' X Y : Field c}
    (h : (curve c).Nonsingular x y) (h' : (curve c).Nonsingular x' y')
    (finite : ¬ (x = x' ∧ y = (curve c).negY x' y'))
    (hX : (curve c).addX x x' ((curve c).slope x x' y y') = X)
    (hY : (curve c).addY x x' y ((curve c).slope x x' y y') = Y) :
    ∃ H : (curve c).Nonsingular X Y, Point.some x y h + Point.some x' y' h' = Point.some X Y H := by
  subst X Y
  exact ⟨nonsingular_add h h' finite, Point.add_some finite⟩

theorem add_secant {x y x' y' : Field c} (h : (curve c).Nonsingular x y)
    (h' : (curve c).Nonsingular x' y') (hx : x ≠ x') :
    let l := (y' - y) / (x' - x)
    let X := l ^ 2 - x - x'
    let Y := l * (x - X) - y
    ∃ H : (curve c).Nonsingular X Y, Point.some x y h + Point.some x' y' h' = Point.some X Y H := by
  have hs : (curve c).slope x x' y y' = (y' - y) / (x' - x) := by
    rw [slope_of_X_ne hx, ← neg_sub y' y, ← neg_sub x' x, neg_div_neg_eq]
  exact finite_sum c h h' (fun e => hx e.1) (by rw [hs, short_x]) (by rw [hs, short_y])

theorem add_vertical {x y y' : Field c} (h : (curve c).Nonsingular x y)
    (h' : (curve c).Nonsingular x y') (hy : y ≠ y') :
    Point.some x y h + Point.some x y' h' = 0 :=
  Point.add_of_Y_eq rfl ((Y_eq_of_X_eq h.left h'.left rfl).resolve_left hy)

private theorem twice_eq_zero (x y : Field c) : 2 * y = 0 ↔ y = (curve c).negY x y := by
  rw [neg_y, two_mul, eq_neg_iff_add_eq_zero]

theorem double_vertical {x y : Field c} (h : (curve c).Nonsingular x y) (hy : 2 * y = 0) :
    Point.some x y h + Point.some x y h = 0 :=
  Point.add_self_of_Y_eq ((twice_eq_zero c x y).mp hy)

theorem double_tangent {x y : Field c} (h : (curve c).Nonsingular x y) (hy : 2 * y ≠ 0) :
    let l := (3 * x ^ 2 + (curve c).a₄) / (2 * y)
    let X := l ^ 2 - 2 * x
    let Y := l * (x - X) - y
    ∃ H : (curve c).Nonsingular X Y, Point.some x y h + Point.some x y h = Point.some X Y H := by
  have hn := (twice_eq_zero c x y).not.mp hy
  have hs : (curve c).slope x x y y = (3 * x ^ 2 + (curve c).a₄) / (2 * y) := by
    rw [slope_of_Y_ne rfl hn, neg_y]
    simp [curve, two_mul]
  apply finite_sum c h h (fun e => hn e.2)
  · rw [hs, short_x, two_mul x, sub_add_eq_sub_sub]
  · rw [hs, short_y, two_mul x, sub_add_eq_sub_sub]

end CurveProof.Short
