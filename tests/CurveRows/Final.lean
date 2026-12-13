import SafeVote.Format2.CurveFinal
import CurveRows.Base
import SafeVote.Format2.Ceremony

namespace CurveRows
open SafeVote SafeVote.Profile SafeVote.Format2

def guardianFinal (c : Context) : IO Unit := do
  let (entry,raw) ← c.row "ceremony-final"
  let record := Ceremony.record c.hd
    (["commit 1", "commit 2"].map (fun s : String => ContestProof.digest s.toUTF8))
    (["share 1 to 2", "share 2 to 1"].map (fun s : String => ContestProof.digest s.toUTF8))
  let [_,_,_,joint,first,second,_] ← c.get "context" | throw (IO.userError "expected both guardian keys")
  let shares := [first,second]
  let check := fun (record : Digest) (e : CeremonyFinal.Evidence) => do
    if c.curve then
      return (← CeremonyFinal.verifyCurve 1 c.hd c.auth 1 record joint shares e).body
    let keys ← ElectionContext.Keys.read c.auth.guardians.length.toUInt64 joint shares
    return (← CeremonyFinal.verify 1 c.pin c.auth 1 record keys e).body
  let evidence := CeremonyFinal.Evidence.mk entry raw
  let b ← IO.ofExcept (check record evidence)
  unless b.index == 1 && b.guardianRecord == record && b.jointKey.val == c.joint &&
      b.shareKey.val == c.share && CeremonyFinal.codec.encode b == raw &&
      Cbor.encode (.array entry.publicFields) == Cbor.encode (.array [.uint 1]) do
    throw (IO.userError "unexpected signed guardian final statement")
  refused (check c.ceremony evidence) "ceremony.incomplete"
  refused (CeremonyFinal.bind 1 c.otherHd entry raw) "row.id"
  let guardian :: _ := c.auth.guardians | throw (IO.userError "empty guardian roster")
  let wrong := CeremonyFinal.signingInput 1 c.otherHd b
  if CeremonyFinal.signatureOK guardian.recordKey.pub wrong b.signature.val then
    throw (IO.userError "accepted final signature under the other suite")
  let last := raw.size - 1
  let changed := raw.set! last (raw[last]! ^^^ 1)
  refused (check record ⟨{entry with bodyDigest := ContestProof.digest changed},changed⟩)
    "ceremony.signature"

end CurveRows
