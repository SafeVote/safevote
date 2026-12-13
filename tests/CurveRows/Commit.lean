import CurveRows.Base
import SafeVote.Format2.CurveCommit

namespace CurveRows
open SafeVote SafeVote.Format2 SafeVote.Profile

private def verifyCommit (c : Context) (curve : Bool) (e : CeremonyCommit.Evidence) :
    Check CeremonyCommit.Body := do
  if curve then return (← CurveCommit.verify 1 c.pin c.auth 1 e).row.body
  return (← CeremonyCommit.verify 1 c.pin c.auth 1 e).body

def guardianCommit (c : Context) : IO Unit := do
  let (entry,raw) ← c.row "ceremony-commit"
  let b ← IO.ofExcept (verifyCommit c c.curve ⟨entry,raw⟩)
  unless b.index == 1 && b.commitments.length == 2 && b.responses.length == 2 &&
      CeremonyCommit.codec.encode b == raw do
    throw (IO.userError "unexpected guardian commitment")
  refused (verifyCommit c (!c.curve) ⟨entry,raw⟩) "row.id"
  let otherId := ContestProof.digest (CeremonyCommit.signingInput 1 c.otherHd b)
  match valid : Authorities.validate c.auth with
  | .error reason => throw (IO.userError reason)
  | .ok () =>
    refused (CeremonyCommit.authenticate 1 c.otherHd c.auth valid 1
      ⟨{entry with id := otherId},raw⟩) "ceremony.signature"
  let changed := CeremonyCommit.codec.encode {b with signature := b.signature.set! 0 (b.signature[0]! ^^^ 1)}
  refused (verifyCommit c c.curve ⟨{entry with bodyDigest := ContestProof.digest changed},changed⟩)
    "ceremony.signature"
  let [wire,bad] ← c.get "ceremony-commit-damaged-proof" | throw (IO.userError "missing re-signed proof")
  let damaged ← IO.ofExcept (LogEntry.decodeRow ⟨16,Log.maxEntryBytes⟩ wire)
  refused (verifyCommit c c.curve ⟨damaged,bad⟩) "proof.guardian"

end CurveRows
