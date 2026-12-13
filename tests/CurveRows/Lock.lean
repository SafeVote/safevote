import CurveRows.Base
import SafeVote.Format2.ElectionLock

namespace CurveRows
open SafeVote SafeVote.Profile SafeVote.Format2

private def damage (sig : ElectionLock.Signature) : ElectionLock.Signature :=
  ⟨sig.val.set! 0 (sig.val[0]! ^^^ 1), by simpa using sig.property⟩

def lock (c : Context) : IO Unit := do
  let (entry,raw) ← c.row "lock"
  let keys := c.auth.recordKeys
  let verify := fun expected evidence =>
    ElectionLock.verifyPinned 1 c.hd c.pin c.rollHead c.code expected keys evidence
  let checked ← IO.ofExcept (verify c.code ⟨entry,raw⟩)
  refused (verify c.other ⟨entry,raw⟩) "lock.code"
  let b := checked.body
  refused (ElectionLock.bind 1 c.otherHd entry raw) "row.id"
  let otherId := ContestProof.digest (ElectionLock.signingInput 1 c.otherHd b)
  refused (ElectionLock.verifyPinned 1 c.otherHd c.pin c.rollHead c.code c.code keys
    ⟨{entry with id := otherId},raw⟩) "lock.signature"
  for changed in [{b with issuerSig := damage b.issuerSig}, {b with reviewerSig := damage b.reviewerSig}] do
    let bytes := ElectionLock.codec.encode changed
    let rebound := {entry with bodyDigest := ⟨sha bytes, Log.sha_size _⟩}
    refused (verify c.code ⟨rebound,bytes⟩) "lock.signature"

end CurveRows
