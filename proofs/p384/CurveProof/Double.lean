import CurveProof.AffineAdd
import CurveProof.Representation
import CurveProof.Tangent

/-! The runtime doubling step preserves the projective representation
of Mathlib's affine group, including the point at infinity. -/
namespace CurveProof.Short

open SafeVote.Sig.Ecdsa (Curve Projective doubledCoordinates)

variable (c : Curve) [hp : Fact (Nat.Prime c.p)]

private theorem double_cast (P : Projective) :
    let R := c.double P
    ((R.X : Field c), (R.Y : Field c), (R.Z : Field c)) =
      doubleCoordinates (curve c).a₄ (P.X : Field c) P.Y P.Z := by
  simp [Curve.double, doubledCoordinates, doubleCoordinates, curve]

private theorem double_z_bounds (P : Projective) :
    0 ≤ (c.double P).Z ∧ (c.double P).Z < (c.p : Int) := by
  have pos : 0 < (c.p : Int) := by exact_mod_cast hp.out.pos
  exact ⟨Int.emod_nonneg _ pos.ne', Int.emod_lt_of_pos _ pos⟩

theorem double_rep {P : Projective} {a : (curve c).Point} (h : Rep c P a) :
    Rep c (c.double P) (a + a) := by
  cases a with
  | zero =>
    change P.Z = 0 at h
    rw [show WeierstrassCurve.Affine.Point.zero + (.zero : (curve c).Point) = .zero by rfl]
    change (c.double P).Z = 0
    simp [Curve.double, doubledCoordinates, h]
  | some x y smooth =>
    obtain ⟨pos, lt, hx, hy⟩ := h
    let R := c.double P
    have cast := double_cast c P
    obtain ⟨lo, hi⟩ := double_z_bounds c P
    by_cases v : 2 * y = 0
    · rw [double_vertical c smooth v]
      change R.Z = 0
      have hz := doubleCoordinates_vertical (curve c).a₄ (P.X : Field c) (P.Y : Field c) P.Z y hy v
      rw [← cast] at hz
      exact Int.eq_zero_of_dvd_of_nonneg_of_lt lo hi
        ((ZMod.intCast_zmod_eq_zero_iff_dvd R.Z c.p).mp hz)
    · obtain ⟨_, add⟩ := double_tangent c smooth v
      rw [add]
      have tangent := doubleCoordinates_tangent (curve c).a₄ (P.X : Field c) (P.Y : Field c)
        (P.Z : Field c) x y hx hy (z_ne_zero c pos lt) v
      dsimp only at tangent
      rw [← cast] at tangent
      obtain ⟨hX, hY, hZ⟩ := tangent
      have nz : R.Z ≠ 0 := fun hz => hZ (by change (R.Z : Field c) = 0; simp [hz])
      exact ⟨lt_of_le_of_ne lo (Ne.symm nz), hi, hX, hY⟩

end CurveProof.Short
