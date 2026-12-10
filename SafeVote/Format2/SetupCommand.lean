import SafeVote.Format2.TestDefinition
import SafeVote.Format2.TestSetup
import Lean.Data.Json

/-! A local synthetic setup exchange. Public material only. The host retains
    the two digests from preparation for every later command. -/
namespace SafeVote.Format2.SetupCommand
open Profile PacketReader TestSetup
open Lean (Json toJson)

inductive Op where
  | prepare | propose | finish

def maxBytes := 17 * (4 + 2097) + 10 * (4 + 19629) + 4 + Log.maxNoteBytes

private def parse (op : Op) : Reader (List Bytes × List Bytes × Bytes) := do
  let keys ← many 17 (frame 2097)
  let signatures ← match op with
    | .prepare => pure []
    | _ => many 10 (frame 19629)
  let note ← match op with
    | .finish => frame Log.maxNoteBytes
    | _ => pure ByteArray.empty
  let s ← get
  unless s.pos == s.input.size do throw "invalid-wire"
  return (keys,signatures,note)

private def bytes (raw : Bytes) : Check Json := do
  let some s := String.fromUTF8? (Log.base64 raw) | throw "invalid-wire"
  return toJson s

private def request (r : Request) : Check Json := do
  return Json.mkObj [("role",toJson r.role), ("kind",toJson r.kind), ("message",← bytes r.message)]

private def voter (v : Bytes × Bytes) : Check Json := do
  return Json.mkObj [("handle",← bytes v.1),("credential",← bytes v.2)]

def check (op : Op) (mode : UInt32) (definition election input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  require (input.size ≤ maxBytes) "limits.exceeded"
  let ((keys,signatures,note),_) ← (parse op).run {input}
  let raw ← TestDefinition.encode (keys.take 13)
  let plan ← TestSetup.prepare raw (keys.drop 13)
  if let .prepare := op then
    return (Json.mkObj [("definition",toJson (Hash.Sha256.Hex.encode plan.pin.val)),
      ("election",toJson (Hash.Sha256.Hex.encode plan.code.val)),
      ("requests",toJson (← plan.requests.mapM request))]).compress
  require (definition == plan.pin.val && election == plan.code.val) "setup.pins"
  if let .propose := op then
    let text ← TestSetup.checkpoint plan signatures
    return (Json.mkObj [("checkpoint",← bytes text)]).compress
  let history ← TestSetup.finish plan signatures note
  let change ← TestSetup.reissue plan signatures
  return (Json.mkObj [("history",← bytes history),("reissue",← bytes change),
    ("voters",toJson (← plan.voters.mapM voter))]).compress

end SafeVote.Format2.SetupCommand
