import CurveProof.EdExtended

/-! Equality of represented Edwards points and the two constructors used by
    decoding and scalar multiplication. -/
namespace CurveProof.Ed
open SafeVote.Sig.Ed25519

private theorem mod_zero (z : Int) : z % p = 0 ↔ (z : F) = 0 := by
  rw [ZMod.intCast_zmod_eq_zero_iff_dvd, Int.dvd_iff_emod_eq_zero]

private theorem cross_zero (x u z w : F) (hz : z ≠ 0) (hw : w ≠ 0) :
    x * z * w - u * w * z = 0 ↔ x = u := by
  rw [show x * z * w - u * w * z = (x - u) * (z * w) by ring,
    mul_eq_zero, or_iff_left (mul_ne_zero hz hw), sub_eq_zero]

theorem point_equal_iff {P Q : Point} {x y u v : F}
    (h : Represents P x y) (k : Represents Q u v) :
    point_equal P Q = true ↔ x = u ∧ y = v := by
  obtain ⟨zp, px, py, _⟩ := h
  obtain ⟨zq, qx, qy, _⟩ := k
  simp only [point_equal, Bool.and_eq_true, beq_iff_eq, mod_zero, Int.cast_sub, Int.cast_mul,
    px, qx, py, qy, cross_zero _ _ _ _ zp zq]

theorem neutral_rep : Represents neutral 0 1 := by
  simp [Represents, neutral]

theorem lift_rep (x y : F) : Represents (lift x y) x y := by
  simp [Represents, lift, Nat.cast_mul]

end CurveProof.Ed
