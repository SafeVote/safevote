import CurveProof.EdComplete

/-! Extended coordinates carry a nonzero scale factor and the product of the
two affine coordinates. The runtime addition formula preserves all four relations. -/
namespace CurveProof.Ed
open SafeVote.Sig.Ed25519

def Represents (P : Point) (x y : F) : Prop :=
  (P.Z : F) ≠ 0 ∧ (P.X : F) = x * P.Z ∧ (P.Y : F) = y * P.Z ∧ (P.T : F) = x*y*P.Z

private theorem cast_mod (v : Int) : ((v % (p : Int) : Int) : F) = (v : F) :=
  ZMod.intCast_mod v p

theorem add_rep {P Q : Point} {x y u v : F} (hx : On x y) (hu : On u v)
    (h : Represents P x y) (k : Represents Q u v) :
    Represents (point_add P Q) (addX x y u v) (addY x y u v) := by
  obtain ⟨hz, hX, hY, hT⟩ := h
  obtain ⟨hw, kX, kY, kT⟩ := k
  obtain ⟨plus, minus⟩ := complete hx hu
  let scale : F := 2 * P.Z * Q.Z
  have scale_ne : scale ≠ 0 := mul_ne_zero (mul_ne_zero (by decide +kernel : (2 : F) ≠ 0) hz) hw
  let a : F := ((P.Y : F) - P.X) * ((Q.Y : F) - Q.X)
  let b : F := ((P.Y : F) + P.X) * ((Q.Y : F) + Q.X)
  let c : F := (P.T : F) * 2 * D * Q.T
  let z : F := (P.Z : F) * 2 * Q.Z
  have e : b - a = scale * (x*v+y*u) := by dsimp [a,b,scale]; rw [hX,hY,kX,kY]; ring
  have f : z - c = scale * (1-D*x*y*u*v) := by dsimp [z,c,scale]; rw [hT,kT]; ring
  have g : z + c = scale * (1+D*x*y*u*v) := by dsimp [z,c,scale]; rw [hT,kT]; ring
  have sum : b + a = scale * (y*v+x*u) := by dsimp [a,b,scale]; rw [hX,hY,kX,kY]; ring
  unfold Represents
  simp only [point_add, cast_mod, Int.cast_mul, Int.cast_sub, Int.cast_add,
    Int.cast_ofNat, Int.cast_natCast]
  change (z-c)*(z+c) ≠ 0 ∧
    (b-a)*(z-c) = addX x y u v * ((z-c)*(z+c)) ∧
    (z+c)*(b+a) = addY x y u v * ((z-c)*(z+c)) ∧
    (b-a)*(b+a) = addX x y u v * addY x y u v * ((z-c)*(z+c))
  rw [e, f, g, sum]
  have ex : addX x y u v * (1 + D*x*y*u*v) = x*v + y*u := div_mul_cancel₀ _ plus
  have ey : addY x y u v * (1 - D*x*y*u*v) = y*v + x*u := div_mul_cancel₀ _ minus
  refine ⟨mul_ne_zero (mul_ne_zero scale_ne minus) (mul_ne_zero scale_ne plus), ?_, ?_, ?_⟩
  · rw [← ex]; ring
  · rw [← ey]; ring
  · rw [← ex, ← ey]; ring

end CurveProof.Ed
