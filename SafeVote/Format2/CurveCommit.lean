import SafeVote.Format2.CeremonyCommit
import SafeVote.Format2.CurveGuardianProof

/-! Verify one signed guardian commitment for the P-384 draft row profile. -/
namespace SafeVote.Format2.CurveCommit
open Profile

structure Checked (version : UInt64) (hd : Digest) (a : Authorities.Block)
    (expected : UInt64) (e : CeremonyCommit.Evidence) where
  valid : Authorities.validate a = .ok ()
  row : CeremonyCommit.Signed version hd a expected e
  proof : CurveGuardianProof.Checked hd
    a.guardians.length.toUInt64 a.threshold row.body.index row.body.commitments
    row.body.transportPub.val row.body.challenge row.body.responses

def verify (version : UInt64) (pin : Digest) (a : Authorities.Block) (expected : UInt64)
    (e : CeremonyCommit.Evidence) : Check (Checked version (ElectionContext.definitionFor .p384 pin) a expected e) := do
  match valid : Authorities.validate a with
  | .error reason => throw reason
  | .ok () =>
    let hd := ElectionContext.definitionFor .p384 pin
    let row ← CeremonyCommit.authenticate version hd a valid expected e
    let b := row.body
    let proof ← CurveGuardianProof.verify hd a.guardians.length.toUInt64 a.threshold b.index
      b.commitments b.transportPub.val b.challenge b.responses
    return ⟨valid,row,proof⟩

end SafeVote.Format2.CurveCommit
