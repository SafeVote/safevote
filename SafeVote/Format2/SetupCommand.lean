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

def maxBytes := 2 * (4 + 256) + (4 + 33) + 4 * (4 + 32) + 3 * (4 + 4) +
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

/-- The low bit selects the four scheduled times and the high bit opts into
    the public test RP. All other bits are reserved. -/
private def timing : Reader (Option TestDefinition.Schedule × TestDefinition.CredentialProfile) := do
  let raw ← frame 33
  match (raw[0]? : Option UInt8), raw.size with
  | some 0, 1 => return (none,.hybrid)
  | some 0x80, 1 => return (none,.mixedTest)
  | some mode, 33 =>
    let profile ← match mode with
      | 1 => pure TestDefinition.CredentialProfile.hybrid
      | 0x81 => pure .mixedTest
      | _ => throw "invalid-wire"
    let atOffset := fun i => (Profile.num (raw.extract i (i + 8))).toUInt64
    return (some ⟨atOffset 1, atOffset 9, atOffset 17, atOffset 25⟩, profile)
  | _, _ => throw "invalid-wire"

private def parse (op : Op) : Reader (String × String ×
    (Option TestDefinition.Schedule × TestDefinition.CredentialProfile) ×
    Roster × List Bytes × Bytes × List Bytes × List Bytes × Bytes) := do
  let title ← label
  let question ← label
  let schedule ← timing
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
  return (title,question,schedule,roster,keys,challenge,proofs,signatures,note)

private def bytes (raw : Bytes) : Check Json := do
  let some s := String.fromUTF8? (Log.base64 raw) | throw "invalid-wire"
  return toJson s

private def request (r : Request) : Check Json := do
  return Json.mkObj [("role",toJson r.role), ("kind",toJson r.kind), ("message",← bytes r.message)]

private def voter (v : Bytes × Bytes) : Check Json := do
  return Json.mkObj [("handle",← bytes v.1),("credential",← bytes v.2)]

/-- Review, enrollment and signature checks are the same for both tally paths.
    The checked definition determines which final history reader is required. -/
private def respond {caps : Definition.Caps} (op : Op) (definition election : Bytes)
    (plan : Plan caps) (finish : Plan caps → List Bytes → Bytes → Check Bytes)
    (voters : List Bytes) (challenge : Bytes) (proofs signatures : List Bytes)
    (note : Bytes) : Check String := do
  let scope := [("definition",toJson (Hash.Sha256.Hex.encode plan.pin.val)),
      ("roll",toJson (Hash.Sha256.Hex.encode plan.rollPin.val)),
      ("election",toJson (Hash.Sha256.Hex.encode plan.code.val))]
  if let .review := op then return (Json.mkObj scope).compress
  -- The host cannot obtain signing requests by substituting a reviewed pin.
  -- Reconstruct the binding from the exact bytes used by this operation.
  let _ ← TestEnrollment.verify ⟨plan.pin,plan.rollPin,plan.code⟩ challenge voters proofs
  if let .prepare := op then
    return (Json.mkObj (("requests",toJson (← plan.requests.mapM request)) :: scope)).compress
  require (definition == plan.pin.val && election == plan.code.val) "setup.pins"
  if let .propose := op then
    let text ← TestSetup.checkpoint plan signatures
    return (Json.mkObj [("checkpoint",← bytes text)]).compress
  let history ← finish plan signatures note
  let change ← TestSetup.reissue plan signatures
  return (Json.mkObj [("history",← bytes history),("reissue",← bytes change),
    ("voters",toJson (← plan.voters.mapM voter))]).compress

private def checkWith (isOpen : Bool) (op : Op) (mode : UInt32) (definition election input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  require (input.size ≤ maxBytes) "limits.exceeded"
  let ((title,question,(schedule,profile),roster,keys,challenge,proofs,signatures,note),_) ←
    (parse op).run {input}
  let voters := keys.drop 13
  if isOpen then
    -- The open rehearsal has no schedule or passkey amendment policy.
    let (none, .hybrid) := (schedule, profile) | throw "class.unsupported"
    let raw ← TestDefinition.encodeOpen title question (keys.take 13)
    let plan ← TestSetup.prepareOpen roster raw voters
    return ← respond op definition election plan TestSetup.finishOpen voters challenge proofs signatures note
  let raw ← TestDefinition.encode title question schedule (keys.take 13) profile
  let plan ← TestSetup.prepare roster raw voters
  respond op definition election plan TestSetup.finish voters challenge proofs signatures note

def check := checkWith false
def checkOpen := checkWith true

end SafeVote.Format2.SetupCommand
