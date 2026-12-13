import CurveProof.EdComplete
namespace CurveProof.Ed

/-- Cancel the common denominator of the curve equation. -/
private theorem cancel_denominators {K : Type*} [Field K] (d a b p m : K)
    (hp : p ≠ 0) (hm : m ≠ 0)
    (eq : b^2*p^2 - a^2*m^2 - (p*m)^2 - d*a^2*b^2 = 0) :
    (b/m)^2 - (a/p)^2 = 1 + d*(a/p)^2*(b/m)^2 := by
  simp only [div_pow]
  field_simp
  linear_combination eq

/-- The affine sum of two Ed25519 points satisfies the same curve equation. -/
theorem closed {x y u v : F} (h : On x y) (k : On u v) :
    On (addX x y u v) (addY x y u v) := by
  obtain ⟨hp, hm⟩ := complete h k
  unfold On at h k ⊢
  unfold addX addY
  apply cancel_denominators _ _ _ _ _ hp hm
  calc
    _ = (y^2 - x^2)*(v^2 - u^2)*(1 + (D*x*y*u*v)^2) - (1 - (D*x*y*u*v)^2)^2 -
          D*x^2*y^2*(v^2 - u^2)^2 - D*u^2*v^2*(y^2 - x^2)^2 := by ring
    _ = 0 := by rw [h, k]; ring

end CurveProof.Ed
