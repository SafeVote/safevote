import CurveProof.Double
import CurveProof.Secant

/-! The runtime branches on cross-products modulo the field prime.
Their vanishing tests equality of affine coordinates even if the
inputs use different projective scale factors. -/
namespace CurveProof.Short
open SafeVote.Sig.Ecdsa (Curve Projective)

variable (c : Curve) [Fact (Nat.Prime c.p)]

private theorem cross_zero {A B Z W : Int} {a b : Field c}
    (hA : (A : Field c) = a * Z) (hB : (B : Field c) = b * W)
    (hZ : (Z : Field c) ≠ 0) (hW : (W : Field c) ≠ 0) :
    (B * Z - A * W) % (c.p : Int) = 0 ↔ a = b := by
  rw [← Int.dvd_iff_emod_eq_zero, ← ZMod.intCast_zmod_eq_zero_iff_dvd]
  rw [Int.cast_sub, Int.cast_mul, Int.cast_mul, hA, hB,
    show b * W * Z - a * Z * W = (b - a) * ((Z : Field c) * W) by ring]
  simp [hZ, hW, sub_eq_zero, eq_comm]

/-- Addition of two represented runtime projective points represents their
sum in Mathlib's affine curve group. -/
theorem add_rep {P Q : Projective} {a b : (curve c).Point} (h : Rep c P a) (k : Rep c Q b) :
    Rep c (c.add P Q) (a + b) := by
  cases a with
  | zero =>
    change P.Z = 0 at h
    change Rep c _ (0 + b)
    simpa [Curve.add, h] using k
  | some x y smooth =>
    obtain ⟨zpos, zlt, hX, hY⟩ := h
    have nz := zpos.ne'
    cases b with
    | zero =>
      change Q.Z = 0 at k
      change Rep c _ (_ + 0)
      simpa [Curve.add, nz, k] using
        (show Rep c P (.some x y smooth) from ⟨zpos,zlt,hX,hY⟩)
    | some x' y' smooth' =>
      obtain ⟨wpos, wlt, hX', hY'⟩ := k
      have nw := wpos.ne'
      have hZ := z_ne_zero c zpos zlt
      have hW := z_ne_zero c wpos wlt
      have vx := cross_zero c hX hX' hZ hW
      have uy := cross_zero c hY hY' hZ hW
      by_cases same : x = x'
      · subst x'
        have hv := vx.mpr rfl
        by_cases equal : y = y'
        · subst y'
          have hu := uy.mpr rfl
          simpa [Curve.add, nz, nw, hv, hu] using
            (double_rep c (show Rep c P (.some x y smooth) from ⟨zpos,zlt,hX,hY⟩))
        · have hu := uy.not.mpr equal
          rw [add_vertical c smooth smooth' equal]
          simp [Curve.add, nz, nw, hv, hu, Rep, Projective.infinity]
      · have hv := vx.not.mpr same
        obtain ⟨_, hs⟩ := add_secant c smooth smooth' same
        rw [hs]
        have sc := secant_coordinates hX hY hX' hY' hZ hW same
        dsimp only at sc
        obtain ⟨_, hz, hx, hy⟩ := sc
        simp only [Curve.add, beq_iff_eq, ite_eq_right nz, ite_eq_right nw, ite_eq_right hv, Rep]
        have hp : 0 < (c.p : Int) := by exact_mod_cast (Fact.out : Nat.Prime c.p).pos
        refine ⟨?_, Int.emod_lt_of_pos _ hp, ?_, ?_⟩
        · apply lt_of_le_of_ne (Int.emod_nonneg _ hp.ne')
          intro zero
          apply hz
          have cast := congrArg (fun v : Int => (v : Field c)) zero.symm
          simpa only [cast_mod c, Int.cast_mul, Int.cast_pow, Int.cast_sub, Int.cast_zero] using cast
        · simpa only [cast_mod c, Int.cast_add, Int.cast_sub, Int.cast_mul, Int.cast_pow] using hx
        · simpa only [cast_mod c, Int.cast_add, Int.cast_sub, Int.cast_mul, Int.cast_pow] using hy

end CurveProof.Short
