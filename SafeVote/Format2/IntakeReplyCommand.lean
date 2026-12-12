import SafeVote.Format2.IntakeReply
import SafeVote.Format2.IntakeDecision
import SafeVote.Format2.StreamIO
import Lean.Data.Json

/-! Bounded offline authentication of a received promise or refusal. -/
namespace SafeVote.Format2.IntakeReplyCommand
open Profile StreamIO Lean

private def digest (hex : String) : Option Digest := do
  guard (hex.utf8ByteSize == 64)
  let bytes ← Hash.Sha256.Hex.decode? hex
  if width : bytes.size = 32 then some ⟨bytes, width⟩ else none

private def report (s : IntakeReply.Statement) : Json :=
  let fields := [("type", toJson s.kind.token), ("subject", toJson (Hash.Sha256.Hex.encode s.subject.val))]
  match s with
  | .received _ time deadline =>
    Json.mkObj (fields ++ [("time", toJson (toString time)), ("deadline", toJson (toString deadline))])
  | .refusal _ code location detail time => Json.mkObj (fields ++ [
      ("time", toJson (toString time)), ("code", toJson code.val),
      ("where", toJson location.val), ("detail", toJson (detail.map Subtype.val))])

private def fromCheck (result : Check α) : Session α := ExceptT.mk (pure result)

private def check (input : IO.FS.Stream) (args : List String) : Session Json := do
  let ["test", pinText, electionText, type, subjectText] := args | throw "invalid-arguments"
  let some pin := digest pinText | throw "invalid-arguments"
  let some election := digest electionText | throw "invalid-arguments"
  let some subject := digest subjectText | throw "invalid-arguments"
  let kind : IntakeReply.Kind ← match type with
    | "received" => pure .received
    | "refusal" => pure .refusal
    | _ => throw "invalid-arguments"
  let history ← field input DefinitionWire.maxBytes
  let size := num (← readExact input 4 "invalid-wire")
  if size > headerLimit then throw "row.oversize"
  let raw ← readExact input size "invalid-wire"
  unless (← input.read 1).isEmpty do throw "invalid-wire"
  let scope ← fromCheck do
    let x ← DefinitionWire.read history
    IntakeReply.trust .test pin election x
  return report (← fromCheck (scope.verify kind subject raw)).statement

/-- Offline test replay. A successful response for a refused submission
    includes its authenticated subject and the refusal to compare with
    the separately signed intake reply. Invalid evidence fails the command. -/
private def step (input : IO.FS.Stream) (args : List String) : Session Json := do
  let ["test", pinText, electionText, kind] := args | throw "invalid-arguments"
  let some pin := digest pinText | throw "invalid-arguments"
  let some election := digest electionText | throw "invalid-arguments"
  unless kind == "checkpoint" || kind == "canvass" do throw "invalid-arguments"
  let t := num (← readExact input 8 "invalid-wire")
  if t > Log.maxNumber then throw "limits.exceeded"
  let base ← field input DefinitionWire.maxBytes
  let packet ← field input SubmissionWire.maxBytes
  let seen ← if kind == "checkpoint" then
      pure (IntakeDecision.Observation.checkpoint (← field input Log.maxNoteBytes))
    else pure (IntakeDecision.Observation.canvass (← field input DefinitionWire.maxBytes))
  unless (← input.read 1).isEmpty do throw "invalid-wire"
  let d ← fromCheck (IntakeDecision.check pin election base packet seen t.toUInt64)
  return Json.mkObj [("subject", toJson (Hash.Sha256.Hex.encode d.subject.val)),
    ("arrival", toJson t), ("size", toJson d.observed.size),
    ("lockIndex", toJson d.observed.lock), ("closeIndex", toJson d.observed.close),
    ("refusal", toJson d.refusal)]

private def finish (request : Session Json) : IO UInt32 := do
  match ← request.run with
  | .error why => IO.println ("refuse " ++ why); return 1
  | .ok answer => IO.println answer.compress; return 0

def run (input : IO.FS.Stream) (args : List String) : IO UInt32 :=
  finish (check input args)

def runStep (input : IO.FS.Stream) (args : List String) : IO UInt32 :=
  finish (step input args)

end SafeVote.Format2.IntakeReplyCommand
