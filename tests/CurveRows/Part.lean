import CurveRows.Base
import SafeVote.Format2.CurveSeal

namespace CurveRows
open SafeVote SafeVote.Format2 SafeVote.Profile

/-- Check the part against the signed header's digest, ballot binding,
definition-derived shape and joint key from the test election context. -/
def checkPart (shape : ContestShape) (ballot expected : Digest) (key raw : Bytes) : IO Unit := do
  let budget := ContestRandomness.profileBudget
  IO.ofExcept (CurveParts.verify shape budget ballot key expected raw)
  let seed := ContestProof.digest "curve-row-part seed".toUTF8
  let honest ← IO.ofExcept (CurveSeal.sealPart shape budget ballot key ⟨seed.val, seed.property⟩ [1,0])
  unless raw == honest do throw (IO.userError "signed curve part differs from Lean's preparation")

  -- Change one in-range scalar, then recompute the body digest to reach the proof equation.
  let .ok (.array [id, columns, .array (.array (.array [challenge,.bytes response] :: branches) :: rest),
      limit, text]) := Cbor.decode ⟨16,BallotPart.maxBytes⟩ raw
    | throw (IO.userError "missing city selection proof")
  let wrong := fixed 48 ((num response + 1) % Sig.Ecdsa.P384.n)
  let modified := Cbor.encode (.array [id, columns,
    .array (.array (.array [challenge,.bytes wrong] :: branches) :: rest), limit, text])
  refused (CurveParts.verify shape budget ballot key (ContestProof.digest modified) modified) "proof.selection"

end CurveRows
