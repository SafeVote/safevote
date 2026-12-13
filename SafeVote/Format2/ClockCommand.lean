import SafeVote.Format2.VerifiedWindow

/-! Test-only native access to the signed admission window and the two clock
    decisions. Storage supplies the locked observation and persists the result. -/
namespace SafeVote.Format2.ClockCommand
open Profile
open Lean (Json toJson)

/-- Read the historical rehearsal interval from a checked definition. -/
def manualValue (value : Cbor.Value) : Check Bool := do
  let .array (_ :: _ :: _ :: _ :: metadata :: _) := value
    | throw "definition.invalid"
  let (opens, closes, _) ← Definition.metadata metadata
  return opens == 10 && closes == 20

/-- Historical rehearsals have a manual clock. An amendment cannot switch
    into or out of this profile, even for an intermediate definition. -/
def report {pin code : Digest} {x : AdmissionWire.Input}
    (v : AdmissionReport.Checked .test pin code x false) : Check Json := do
  let checkpoint := v.timeline.checkpoint.checkpoint
  let reply := fun (schedule : Json) => (Json.mkObj [
    ("root", toJson (Hash.Sha256.Hex.encode checkpoint.root)),
    ("size", toJson checkpoint.size), ("window", schedule)])
  if ← manualValue v.timeline.start.checked.value then
    for epoch in v.timeline.view.successors do
      require (← manualValue epoch.checked.value) "class.unsupported"
    return reply .null
  let w ← AdmissionWindow.fromChecked v
  require (w.closes.toNat ≤ Log.maxNumber) "limits.exceeded"
  return reply (Json.mkObj [("opens", toJson w.opens.toNat), ("closes", toJson w.closes.toNat)])

/-- Authenticate the whole history before interpreting its schedule. -/
def readHead (pin code : Digest) (input : Bytes) : Check Json := do
  let x ← AdmissionWire.read input
  let v ← AdmissionReport.verify .test pin code x
  report v

def window (definitionPin electionCode input : Bytes) : Check String := do
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  return (← readHead pin code input).compress

/-- One tag followed by four big-endian second counts (opens, closes, high, now). -/
def limit : Nat := 33

private def second (input : Bytes) (offset : Nat) : Check UInt64 := do
  let some n := Log.stamp (input.extract offset (offset + 8)) | throw "invalid-wire"
  return n.toUInt64

def decideTime (input : Bytes) : Check String := do
  require (input.size ≤ limit) "limits.exceeded"
  require (input.size == limit) "invalid-wire"
  let tag := input[0]!
  require (tag ≤ 2) "invalid-wire"
  let opens ← second input 1
  let closes ← second input 9
  let high ← second input 17
  let now ← second input 25
  if h : opens < closes then
    let w : AdmissionWindow.Window := ⟨opens, closes, h⟩
    let d := if tag == 0 then AdmissionWindow.reserve w high now true true false
      else AdmissionWindow.freeze w high now (tag == 2) false
    return (Json.mkObj [("high", toJson d.high.toNat), ("allowed", toJson d.allowed)]).compress
  else throw "invalid-wire"

end SafeVote.Format2.ClockCommand
