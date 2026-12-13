import CurveProof.EdLift

/-! Concrete Ed25519 base-point facts for the executable's extended coordinates. -/
namespace CurveProof.Ed
open SafeVote.Sig.Ed25519

theorem base_lift : B = lift (B.X : F) (B.Y : F) := by rfl

theorem base_on : On (B.X : F) (B.Y : F) := by
  apply on_lift
  rw [← base_lift]
  decide +kernel

theorem base_not_zero : (B.X : F) ≠ 0 := by decide +kernel

set_option maxRecDepth 8192 in
set_option maxHeartbeats 1000000 in
theorem base_period : point_equal (point_mul L B) neutral = true := by decide +kernel

end CurveProof.Ed
