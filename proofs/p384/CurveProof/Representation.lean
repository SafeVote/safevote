import CurveProof.Affine
import CurveProof.Inverse

/-! The runtime branches on the integer Z before inverting it, so the
    relation retains the denominator bounds as well as the field equations. -/
namespace CurveProof.Short
open SafeVote.Sig.Ecdsa (Curve Projective)

variable (c : Curve) [hp : Fact (Nat.Prime c.p)]

def Rep (P : Projective) : (curve c).Point → Prop
  | .zero => P.Z = 0
  | .some x y _ => 0 < P.Z ∧ P.Z < (c.p : Int) ∧
      (P.X : Field c) = x * P.Z ∧ (P.Y : Field c) = y * P.Z

@[simp] theorem cast_mod (z : Int) : ((z % (c.p : Int) : Int) : Field c) = (z : Field c) :=
  ZMod.intCast_mod z c.p

theorem z_ne_zero {z : Int} (pos : 0 < z) (lt : z < (c.p : Int)) :
    (z : Field c) ≠ 0 := by
  intro h
  have hv := ZMod.val_intCast (n := c.p) z
  rw [Int.emod_eq_of_lt (by omega) lt, h] at hv
  simp at hv
  omega

theorem rep_from (a : (curve c).Point) : Rep c (fromMathlib c a).toProjective a := by
  cases a with
  | zero => rfl
  | some x y h =>
    change 0 < (1 : Int) ∧ (1 : Int) < c.p ∧
      ((x.val : Int) : Field c) = x * (1 : Int) ∧ ((y.val : Int) : Field c) = y * (1 : Int)
    refine ⟨by decide, by exact_mod_cast hp.out.one_lt, ?_, ?_⟩ <;> simp

theorem Rep.toAffine {P : Projective} {a : (curve c).Point} (h : Rep c P a) :
    c.toAffine P = fromMathlib c a := by
  cases a with
  | zero => exact toAffine_zero c P h
  | some x y hxy =>
    obtain ⟨pos,lt,hx,hy⟩ := h
    rw [toAffine_nonzero c P pos lt,hx,hy,
      mul_div_cancel_right₀ _ (z_ne_zero c pos lt),mul_div_cancel_right₀ _ (z_ne_zero c pos lt)]
    rfl

end CurveProof.Short
