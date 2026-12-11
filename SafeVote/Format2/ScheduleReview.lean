import SafeVote.Format2.AdmissionReport

/-! Read-only review of cited closing-time extensions in a witnessed test history.
    The result does not change the window stored by a recorder. -/
namespace SafeVote.Format2.ScheduleReview
open Profile
open Lean (Json toJson)

private def hours (definition : Cbor.Value) : Check (UInt64 × UInt64) := do
  let .array (_ :: _ :: _ :: _ :: metadata :: _) := definition | throw "definition.invalid"
  let (opens, closes, _) ← Definition.metadata metadata
  require (!(opens == 10 && closes == 20)) "class.unsupported"
  require (closes.toNat ≤ Log.maxNumber) "limits.exceeded"
  return (opens, closes)

private def extension (change : DefinitionTimeline.Change) (raw : Bytes) : Check Json := do
  let (opens, oldClose) ← hours change.before
  let (_, newClose) ← hours change.after
  let paths := DefinitionDiff.changed change.before change.after
  require (paths.all (fun p => p.head? == some 3 || p == [4,5]) && oldClose < newClose)
    "class.unsupported"
  -- AdmissionReport already authenticated this body in log order under the locked keys.
  let .ok body := DefinitionAmendment.codec.decode ⟨16, headerLimit⟩ raw | throw "invalid-wire"
  let some evidence := body.evidence | throw "class.unsupported"
  return Json.mkObj [("position",toJson change.position), ("state",toJson change.state),
    ("opens",toJson opens.toNat), ("oldCloses",toJson oldClose.toNat),
    ("closes",toJson newClose.toNat), ("kind",toJson evidence.kind.val),
    ("reference",toJson evidence.reference),
    ("evidenceSha256",toJson (evidence.digest.map fun d => Hash.Sha256.Hex.encode d.val))]

def check (definitionPin electionCode input : Bytes) : Check String := do
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let x ← AdmissionWire.read input
  let v ← AdmissionReport.verify .test pin code x
  let (opens, closes) ← hours v.timeline.start.checked.value
  let changes := v.timeline.view.changes
  require (changes.length == x.rules.changes.length) "row.missing"
  let amendments ← (changes.zip x.rules.changes).mapM fun (c, raw, _) => extension c raw
  let head := v.timeline.checkpoint.checkpoint
  let result := (Json.mkObj [("root",toJson (Hash.Sha256.Hex.encode head.root)),
    ("size",toJson head.size), ("opens",toJson opens.toNat), ("lockedCloses",toJson closes.toNat),
    ("extensions",toJson amendments)]).compress
  require (result.utf8ByteSize ≤ DefinitionWire.maxBytes) "limits.exceeded"
  return result

end SafeVote.Format2.ScheduleReview
