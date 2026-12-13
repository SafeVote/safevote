import SafeVote.Profile.P384

/-! Generator facts for the concrete P-384 suite used by the verifier. -/
namespace CurveProof
open SafeVote.Profile.P384 (suite)

theorem g_ne_one : suite.g ≠ suite.one := by intro h; cases h

theorem gInv_mul : suite.mul suite.gInv suite.g = suite.one := rfl

theorem member_g : suite.member suite.g = true := by decide +kernel

theorem member_gInv : suite.member suite.gInv = true := by decide +kernel

end CurveProof
