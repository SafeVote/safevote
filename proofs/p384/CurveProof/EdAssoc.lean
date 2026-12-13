import CurveProof.EdClosure
import Mathlib.Tactic.FieldSimp
import Mathlib.Tactic.LinearCombination

namespace CurveProof.Ed

/-- Clear the four nonzero denominators from a cross-product of two nested additions. -/
private theorem cross {K : Type*} [Field K] (p q r s m n t w A B C E f g : K)
    (hm : m ≠ 0) (hn : n ≠ 0) (ht : t ≠ 0) (hw : w ≠ 0)
    (eq : (A*p*n+B*q*m)*(t*w+g*r*s) = (C*r*w+E*s*t)*(m*n+f*p*q)) :
    (A*(p/m)+B*(q/n))*(1+g*(r/t)*(s/w)) = (C*(r/t)+E*(s/w))*(1+f*(p/m)*(q/n)) := by
  field_simp
  linear_combination eq

private theorem polynomialX {K : Type*} [CommRing K] (d x y u v a b : K)
    (h : y^2-x^2 = 1+d*x^2*y^2) (k : v^2-u^2 = 1+d*u^2*v^2) (l : b^2-a^2 = 1+d*a^2*b^2) :
  let p := x*v+y*u
  let q := y*v+x*u
  let r := u*b+v*a
  let s := v*b+u*a
  let m := 1+d*x*y*u*v
  let n := 1-d*x*y*u*v
  let t := 1+d*u*v*a*b
  let w := 1-d*u*v*a*b
  (b*p*n+a*q*m)*(t*w+d*x*y*r*s) = (y*r*w+x*s*t)*(m*n+d*a*b*p*q) := by
  dsimp only
  grobner (ringSteps := 400000)

private theorem polynomialY {K : Type*} [CommRing K] (d x y u v a b : K)
    (h : y^2-x^2 = 1+d*x^2*y^2) (k : v^2-u^2 = 1+d*u^2*v^2) (l : b^2-a^2 = 1+d*a^2*b^2) :
  let p := x*v+y*u
  let q := y*v+x*u
  let r := u*b+v*a
  let s := v*b+u*a
  let m := 1+d*x*y*u*v
  let n := 1-d*x*y*u*v
  let t := 1+d*u*v*a*b
  let w := 1-d*u*v*a*b
  (a*p*n+b*q*m)*(t*w+(-(d*x*y))*r*s) = (x*r*w+y*s*t)*(m*n+(-(d*a*b))*p*q) := by
  dsimp only
  grobner (ringSteps := 400000)

/-- The affine addition law associates on any three curve points. Completeness
allows cross-multiplication at both levels of each parenthesization. -/
theorem associative {x y u v a b : F} (h : On x y) (k : On u v) (l : On a b) :
    addX (addX x y u v) (addY x y u v) a b = addX x y (addX u v a b) (addY u v a b) ∧
    addY (addX x y u v) (addY x y u v) a b = addY x y (addX u v a b) (addY u v a b) := by
  obtain ⟨lp, lm⟩ := complete h k
  obtain ⟨rp, rm⟩ := complete k l
  obtain ⟨llp, llm⟩ := complete (closed h k) l
  obtain ⟨rrp, rrm⟩ := complete h (closed k l)
  constructor
  · apply (div_eq_div_iff llp rrp).mpr
    unfold addX addY
    convert cross _ _ _ _ _ _ _ _ b a y x (D*a*b) (D*x*y) lp lm rp rm
      (polynomialX D x y u v a b h k l) using 1 <;> ring
  · apply (div_eq_div_iff llm rrm).mpr
    unfold addX addY
    convert cross _ _ _ _ _ _ _ _ a b x y (-(D*a*b)) (-(D*x*y)) lp lm rp rm
      (polynomialY D x y u v a b h k l) using 1 <;> ring

end CurveProof.Ed
