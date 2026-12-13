import CurveProof.AffineAdd
import CurveProof.Representation
import CurveProof.Tangent

/-! The P-384 runtime doubling step preserves the projective representation
of Mathlib's affine group, including the point at infinity. -/
namespace CurveProof.P384

open SafeVote.Sig.Ecdsa (Curve Projective P384 doubledCoordinates)

private theorem double_cast (P : Projective) :
    let R := P384.double P
    ((R.X : Field), (R.Y : Field), (R.Z : Field)) =
      doubleCoordinates curve.a₄ (P.X : Field) P.Y P.Z := by
  simp [Curve.double, doubledCoordinates, doubleCoordinates, curve]

private theorem double_z_bounds (P : Projective) :
    0 ≤ (P384.double P).Z ∧ (P384.double P).Z < (P384.p : Int) := by
  have hp : 0 < (P384.p : Int) := by decide
  exact ⟨Int.emod_nonneg _ hp.ne', Int.emod_lt_of_pos _ hp⟩

theorem double_rep {P : Projective} {a : curve.Point} (h : Rep P a) :
    Rep (P384.double P) (a + a) := by
  cases a with
  | zero =>
    change P.Z = 0 at h
    rw [show WeierstrassCurve.Affine.Point.zero + (.zero : curve.Point) = .zero by rfl]
    change (P384.double P).Z = 0
    simp [Curve.double, doubledCoordinates, h]
  | some x y smooth =>
    obtain ⟨pos, lt, hx, hy⟩ := h
    let R := P384.double P
    have cast := double_cast P
    obtain ⟨lo, hi⟩ := double_z_bounds P
    by_cases v : 2 * y = 0
    · rw [double_vertical smooth v]
      change R.Z = 0
      have hz := doubleCoordinates_vertical curve.a₄ (P.X : Field) (P.Y : Field) P.Z y hy v
      rw [← cast] at hz
      exact Int.eq_zero_of_dvd_of_nonneg_of_lt lo hi
        ((ZMod.intCast_zmod_eq_zero_iff_dvd R.Z P384.p).mp hz)
    · obtain ⟨_, add⟩ := double_tangent smooth v
      rw [add]
      have tangent := doubleCoordinates_tangent curve.a₄ (P.X : Field) (P.Y : Field)
        (P.Z : Field) x y hx hy (z_ne_zero pos lt) v
      dsimp only at tangent
      rw [← cast] at tangent
      obtain ⟨hX, hY, hZ⟩ := tangent
      have nz : R.Z ≠ 0 := fun hz => hZ (by change (R.Z : Field) = 0; simp [hz])
      exact ⟨lt_of_le_of_ne lo (Ne.symm nz), hi, hX, hY⟩

end CurveProof.P384
