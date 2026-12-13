import CurveProof.EdField

namespace CurveProof.Ed
open SafeVote.Sig.Ed25519

theorem on_lift {x y : F} (h : onCurve (lift x y) = true) : On x y := by
  simp only [onCurve, Bool.and_eq_true, beq_iff_eq] at h
  have eq := h.1.1
  rw [← Int.dvd_iff_emod_eq_zero, ← ZMod.intCast_zmod_eq_zero_iff_dvd] at eq
  simp only [lift, Int.cast_sub, Int.cast_mul, Int.cast_natCast, Int.cast_one,
    ZMod.natCast_zmod_val, ZMod.natCast_mod, Nat.cast_mul] at eq
  unfold On D
  rw [pow_two, pow_two, sub_eq_iff_eq_add.mp (sub_eq_zero.mp eq)]
  ring

end CurveProof.Ed
