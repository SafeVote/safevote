import SafeVote.Format2.TestEnrollment
import SafeVote.Format2.TestDefinition
import SafeVote.Format2.TestSetup
import Lean.Data.Json

/-! A local synthetic setup exchange. Public material only. The host retains
    the two digests from preparation for every later command. -/
namespace SafeVote.Format2.SetupCommand
open Profile PacketReader TestSetup
open Lean (Json toJson)

inductive Op where
  | review | prepare | propose | finish

def maxBytes := 2 * (4 + 256) + 4 * (4 + 32) + 3 * (4 + 4) +
  17 * (4 + 2097) + (4 + 32) + 4 * (4 + 3405) + 10 * (4 + 19629) + 4 + Log.maxNoteBytes

private def label : Reader String := do
  let some text := String.fromUTF8? (← frame 256) | throw "invalid-wire"
  unless !text.trimAscii.isEmpty && text.toList.all (fun c => c.toNat ≥ 32 && c.toNat != 127) do
    throw "invalid-wire"
  return text

private def pin : Reader Digest := do
  let raw ← frame 32
  if h : raw.size = 32 then return ⟨raw,h⟩
  throw "invalid-wire"

private def assignment : Reader Assignment := do
  let handle ← pin
  match String.fromUTF8? (← frame 4) with
  | some "east" => return ⟨handle,.of "east"⟩
  | some "west" => return ⟨handle,.of "west"⟩
  | _ => throw "invalid-wire"

private def parse (op : Op) : Reader (String × String × Roster × List Bytes × Bytes × List Bytes × List Bytes × Bytes) := do
  let title ← label
  let question ← label
  let roster : Roster := ⟨← pin, ← assignment, ← assignment, ← assignment⟩
  let keys ← many 17 (frame 2097)
  let (challenge,proofs) ← match op with
    | .review => pure (ByteArray.empty,[])
    | _ => do pure ((← pin).val,← many 4 (frame 3405))
  let signatures ← match op with
    | .review | .prepare => pure []
    | _ => many 10 (frame 19629)
  let note ← match op with
    | .finish => frame Log.maxNoteBytes
    | _ => pure ByteArray.empty
  let s ← get
  unless s.pos == s.input.size do throw "invalid-wire"
  return (title,question,roster,keys,challenge,proofs,signatures,note)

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
  let ((title,question,roster,keys,challenge,proofs,signatures,note),_) ← (parse op).run {input}
  let raw ← TestDefinition.encode title question (keys.take 13)
  let plan ← TestSetup.prepare roster raw (keys.drop 13)
  let scope := [("definition",toJson (Hash.Sha256.Hex.encode plan.pin.val)),
      ("roll",toJson (Hash.Sha256.Hex.encode plan.rollPin.val)),
      ("election",toJson (Hash.Sha256.Hex.encode plan.code.val))]
  if let .review := op then return (Json.mkObj scope).compress
  -- The host cannot obtain signing requests by substituting a reviewed pin.
  -- Reconstruct the binding from the exact bytes used by this operation.
  let _ ← TestEnrollment.verify ⟨plan.pin,plan.rollPin,plan.code⟩ challenge (keys.drop 13) proofs
  if let .prepare := op then
    return (Json.mkObj (("requests",toJson (← plan.requests.mapM request)) :: scope)).compress
  require (definition == plan.pin.val && election == plan.code.val) "setup.pins"
  if let .propose := op then
    let text ← TestSetup.checkpoint plan signatures
    return (Json.mkObj [("checkpoint",← bytes text)]).compress
  let history ← TestSetup.finish plan signatures note
  let change ← TestSetup.reissue plan signatures
  return (Json.mkObj [("history",← bytes history),("reissue",← bytes change),
    ("voters",toJson (← plan.voters.mapM voter))]).compress

end SafeVote.Format2.SetupCommand
