import CurveProof.Double
import CurveProof.Secant

/-! The runtime branches on cross-products modulo the field prime.
Their vanishing tests equality of affine coordinates even if the
inputs use different projective scale factors. -/
namespace CurveProof.P384
open SafeVote.Sig.Ecdsa (P384 Curve Projective)

private theorem cross_zero {A B Z W : Int} {a b : Field}
    (hA : (A : Field) = a * Z) (hB : (B : Field) = b * W)
    (hZ : (Z : Field) ≠ 0) (hW : (W : Field) ≠ 0) :
    (B * Z - A * W) % (P384.p : Int) = 0 ↔ a = b := by
  rw [← Int.dvd_iff_emod_eq_zero, ← ZMod.intCast_zmod_eq_zero_iff_dvd]
  rw [Int.cast_sub, Int.cast_mul, Int.cast_mul, hA, hB,
    show b * W * Z - a * Z * W = (b - a) * ((Z : Field) * W) by ring]
  simp [hZ, hW, sub_eq_zero, eq_comm]

/-- Addition of two represented runtime projective points represents their
sum in Mathlib's affine curve group. -/
theorem add_rep {P Q : Projective} {a b : curve.Point} (h : Rep P a) (k : Rep Q b) :
    Rep (P384.add P Q) (a + b) := by
  cases a with
  | zero =>
    change P.Z = 0 at h
    change Rep _ (0 + b)
    simpa [Curve.add, h] using k
  | some x y smooth =>
    obtain ⟨zpos, zlt, hX, hY⟩ := h
    have nz := zpos.ne'
    cases b with
    | zero =>
      change Q.Z = 0 at k
      change Rep _ (_ + 0)
      simpa [Curve.add, nz, k] using
        (show Rep P (.some x y smooth) from ⟨zpos,zlt,hX,hY⟩)
    | some x' y' smooth' =>
      obtain ⟨wpos, wlt, hX', hY'⟩ := k
      have nw := wpos.ne'
      have hZ := z_ne_zero zpos zlt
      have hW := z_ne_zero wpos wlt
      have vx := cross_zero hX hX' hZ hW
      have uy := cross_zero hY hY' hZ hW
      by_cases same : x = x'
      · subst x'
        have hv := vx.mpr rfl
        by_cases equal : y = y'
        · subst y'
          have hu := uy.mpr rfl
          simpa [Curve.add, nz, nw, hv, hu] using
            (double_rep (show Rep P (.some x y smooth) from ⟨zpos,zlt,hX,hY⟩))
        · have hu := uy.not.mpr equal
          rw [add_vertical smooth smooth' equal]
          simp [Curve.add, nz, nw, hv, hu, Rep, Projective.infinity]
      · have hv := vx.not.mpr same
        obtain ⟨_, hs⟩ := add_secant smooth smooth' same
        rw [hs]
        have sc := secant_coordinates hX hY hX' hY' hZ hW same
        dsimp only at sc
        obtain ⟨_, hz, hx, hy⟩ := sc
        simp only [Curve.add, beq_iff_eq, ite_eq_right nz, ite_eq_right nw, ite_eq_right hv, Rep]
        have hp : 0 < (P384.p : Int) := by decide
        refine ⟨?_, Int.emod_lt_of_pos _ hp, ?_, ?_⟩
        · apply lt_of_le_of_ne (Int.emod_nonneg _ hp.ne')
          intro zero
          apply hz
          have cast := congrArg (fun v : Int => (v : Field)) zero.symm
          simpa only [cast_mod, Int.cast_mul, Int.cast_pow, Int.cast_sub, Int.cast_zero] using cast
        · simpa only [cast_mod, Int.cast_add, Int.cast_sub, Int.cast_mul, Int.cast_pow] using hx
        · simpa only [cast_mod, Int.cast_add, Int.cast_sub, Int.cast_mul, Int.cast_pow] using hy

end CurveProof.P384
