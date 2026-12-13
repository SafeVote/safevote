import CurveProof.Affine
import CurveProof.Inverse

/-! The runtime branches on the integer Z before inverting it, so the
    relation retains the denominator bounds as well as the field equations. -/
namespace CurveProof.P384
open SafeVote.Sig.Ecdsa (P384 Projective Point)

def Rep (P : Projective) : curve.Point → Prop
  | .zero => P.Z = 0
  | .some x y _ => 0 < P.Z ∧ P.Z < (P384.p : Int) ∧
      (P.X : Field) = x * P.Z ∧ (P.Y : Field) = y * P.Z

@[simp] theorem cast_mod (z : Int) : ((z % (P384.p : Int) : Int) : Field) = (z : Field) :=
  ZMod.intCast_mod z P384.p

theorem z_ne_zero {z : Int} (pos : 0 < z) (lt : z < (P384.p : Int)) :
    (z : Field) ≠ 0 := by
  intro h
  have hv := ZMod.val_intCast (n := P384.p) z
  rw [Int.emod_eq_of_lt (by omega) lt, h] at hv
  simp at hv
  omega

theorem rep_from (a : curve.Point) : Rep (fromMathlib a).toProjective a := by
  cases a with
  | zero => rfl
  | some x y h =>
    change 0 < (1 : Int) ∧ (1 : Int) < P384.p ∧
      ((x.val : Int) : Field) = x * (1 : Int) ∧ ((y.val : Int) : Field) = y * (1 : Int)
    refine ⟨by decide,by decide,?_,?_⟩ <;> simp

theorem Rep.toAffine {P : Projective} {a : curve.Point} (h : Rep P a) :
    P384.toAffine P = fromMathlib a := by
  cases a with
  | zero => exact toAffine_zero P384 P h
  | some x y hxy =>
    obtain ⟨pos,lt,hx,hy⟩ := h
    rw [toAffine_nonzero P384 P pos lt,hx,hy,
      mul_div_cancel_right₀ _ (z_ne_zero pos lt),mul_div_cancel_right₀ _ (z_ne_zero pos lt)]
    rfl

end CurveProof.P384
