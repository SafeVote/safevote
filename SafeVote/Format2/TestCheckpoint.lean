import SafeVote.Format2.PacketReader
import SafeVote.Log.Policy
import Lean.Data.Json

/-! Synthetic checkpoint signing for a caller-supplied roster. The operator
    authenticates the election and proposed history separately. Only public
    keys, times, checkpoint text and signatures enter this exchange. -/
namespace SafeVote.Format2.TestCheckpoint
open Profile PacketReader
open Lean (Json toJson)

private structure Participant where
  name : Bytes
  key : Bytes
  time : Nat

/-- Three LF-terminated lines: origin, decimal size, base64 root. -/
private def textLimit := 255 + 16 + 44 + 3

def maxBytes := 4 + textLimit + 4 + Log.maxSignatures *
  (4 + 255 + 4 + Log.checkpointScheme.keySize + 4 + 8 + 4 + Log.checkpointScheme.signatureSize)

private def parse (finish : Bool) : Reader (Bytes × List Participant × List Bytes) := do
  let text ← frame textLimit
  let n ← count Log.maxSignatures
  let participants ← many n do
    let name ← frame 255
    let key ← frame Log.checkpointScheme.keySize
    let some time := Log.stamp (← frame 8) | throw "invalid-wire"
    pure (Participant.mk name key time)
  let signatures ← if finish then many n do
      let sig ← frame Log.checkpointScheme.signatureSize
      unless sig.size == Log.checkpointScheme.signatureSize do throw "invalid-wire"
      pure sig
    else pure []
  let s ← get
  unless s.pos == s.input.size do throw "invalid-wire"
  return (text, participants, signatures)

private def bytes (raw : Bytes) : Check Json := do
  let some s := String.fromUTF8? (Log.base64 raw) | throw "invalid-wire"
  return toJson s

/-- The exact printed bytes must verify for intake and every requested witness. -/
private def assemble (t : Log.CheckpointTrust) (text : Bytes) (participants : List Participant)
    (signatures : List Bytes) : Check {raw : Bytes // ∃ v, t.verify raw = .ok v} := do
  let lines := participants.zipWith (fun p sig =>
    Log.Line.mk p.name (Log.keyId p.name Log.checkpointType p.key)
      (Log.bigEndian 8 p.time ++ sig)) signatures
  let some note := Log.printNote ⟨text, lines⟩ | throw Log.Refusal.checkpoint
  match h : t.verify note with
  | .error reason => throw reason
  | .ok v => return ⟨note, v, h⟩

def check (finish : Bool) (input : Bytes) : Check String := do
  require (input.size ≤ maxBytes) "limits.exceeded"
  let ((text, participants, signatures), _) ← (parse finish).run {input}
  let intake :: witnesses := participants | throw Log.Refusal.definition
  let trust : Log.CheckpointTrust := ⟨intake.name, intake.key,
    witnesses.map (fun w => (w.name, w.key)), witnesses.length⟩
  require trust.ok Log.Refusal.definition
  let some c := Log.readCheckpoint text | throw Log.Refusal.checkpoint
  require (c.extensions.isEmpty && Log.printCheckpoint c == some text) Log.Refusal.checkpoint
  require (c.origin == trust.origin) Log.Refusal.origin
  if finish then
    let note ← assemble trust text participants signatures
    return (Json.mkObj [("note", ← bytes note.val)]).compress
  let messages ← participants.mapM fun p =>
    bytes (Log.message Log.checkpointType.form p.name p.time c text)
  return (Json.mkObj [("messages", toJson messages)]).compress

end SafeVote.Format2.TestCheckpoint
