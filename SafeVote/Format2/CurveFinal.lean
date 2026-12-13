import SafeVote.Format2.CeremonyFinal
import SafeVote.Format2.CurveContext

namespace SafeVote.Format2.CeremonyFinal
open Profile

/-- Check a P-384 final row against the caller's expected record and keys. The
caller derives H_D and the expected keys from the preceding signed ceremony. -/
def verifyCurve (version : UInt64) (hd : Digest) (a : Authorities.Block)
    (index : UInt64) (record : Digest) (joint : Bytes) (shares : List Bytes) (e : Evidence) :
    Check (Pinned version hd a index record joint shares e) := do
  match valid : Authorities.validate a with
  | .error code => throw code
  | .ok () =>
    CurveContext.checkKeys a.guardians.length joint shares
    checkExpected version hd a valid index record joint shares (fun raw => (P384.decode raw).isSome) e

end SafeVote.Format2.CeremonyFinal
