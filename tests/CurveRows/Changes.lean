import CurveRows.Base
import SafeVote.Format2.RollAmendment
import SafeVote.Format2.DefinitionAmendment

namespace CurveRows
open SafeVote SafeVote.Format2 SafeVote.Profile

private def changeSig (body : Bytes) : Bytes :=
  let last := body.size - 1
  body.set! last (body[last]! ^^^ 1)

def changes (c : Context) : IO Unit := do
  let [oldKey, newKey] ← c.get "replacement" | throw (IO.userError "expected both credential bodies")
  let (entry, raw) ← c.row "roll-amend"
  let evidence : RollAmendment.Evidence := ⟨1, entry, raw, newKey⟩
  let verifyRoll := fun code => RollAmendment.verify 1 code c.auth.rowKeys
  let roll ← IO.ofExcept (verifyRoll c.code evidence)
  let b := roll.body
  let handle := ContestProof.digest "synthetic credential replacement handle".toUTF8
  unless b.handle == handle && b.oldId == ContestProof.digest oldKey &&
      b.newId == ContestProof.digest newKey && b.oldId != b.newId && b.effect == .voidEarlier &&
      b.reason == .lost && RollAmendment.codec.encode b == raw &&
      Cbor.encode (.array entry.publicFields) == Cbor.encode (.array [.bytes handle.val, .bytes b.newId.val, .text "void-earlier"]) do
    throw (IO.userError "wrong credential replacement statement or public fields")
  refused (verifyRoll c.code {evidence with newBody := oldKey}) "amend.credential"
  refused (verifyRoll c.other evidence) "row.id"
  let otherId := ContestProof.digest (RollAmendment.signingInput 1 c.other b)
  refused (verifyRoll c.other {evidence with entry := {entry with id := otherId}}) "amend.signature"
  let changed := changeSig raw
  let altered := {entry with bodyDigest := ContestProof.digest changed}
  refused (verifyRoll c.code {evidence with entry := altered, body := changed}) "amend.signature"

  let [successor] ← c.get "successor" | throw (IO.userError "expected the successor definition")
  let value ← IO.ofExcept ((Cbor.decode ⟨16, Authorities.maxBytes⟩ successor).mapError (·.code))
  unless (← IO.ofExcept (Definition.version value)) == (2, some c.pin) do
    throw (IO.userError "successor link differs from the locked definition")
  let (entry, raw) ← c.row "definition-amend"
  let verifyDefinition := DefinitionAmendment.verify c.auth 1
  let amendment ← IO.ofExcept (verifyDefinition c.code entry raw)
  let b := amendment.body
  unless b.number == 1 && b.previous == c.pin && b.definitionDigest == ContestProof.digest successor &&
      b.effects.isEmpty && b.evidence.isNone && DefinitionAmendment.codec.encode b == raw &&
      Cbor.encode (.array entry.publicFields) == Cbor.encode (.array [.uint 1, .bytes b.definitionDigest.val]) do
    throw (IO.userError "wrong definition amendment statement or public fields")
  refused (verifyDefinition c.other entry raw) "row.id"
  let otherId := ContestProof.digest (DefinitionAmendment.signingInput 1 c.other b)
  refused (verifyDefinition c.other {entry with id := otherId} raw) "amend.signature"
  let changed := changeSig raw
  refused (verifyDefinition c.code {entry with bodyDigest := ContestProof.digest changed} changed)
    "amend.signature"

end CurveRows
